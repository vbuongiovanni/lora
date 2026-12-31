// SQLite is the source of truth (TR20): WAL with synchronous = FULL, one transaction per action.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { limitsSchema, optionsSchema } from '@lora/protocol';
import { loadGame, type DealSummary, type Seat } from '@lora/rules';
import { z } from 'zod';
import type { Log } from './log.ts';
import { DAY_MS, FINISHED_KEEP_MS, type GameRecord } from './record.ts';
import type { Guest, Storage, StoredGame } from './storage.ts';

/**
 * Raise when the tables change. A release must also work with the next version's changes (TR51),
 * so only additions are allowed and a newer number is not an error.
 */
export const DATABASE_VERSION = 1;

const TABLES = `
  CREATE TABLE guests (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    language TEXT NOT NULL,
    used_at INTEGER NOT NULL
  );
  CREATE TABLE games (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    status TEXT NOT NULL,
    version INTEGER NOT NULL,
    turn_version INTEGER NOT NULL,
    options TEXT NOT NULL,
    limits TEXT NOT NULL,
    seats TEXT NOT NULL,
    state TEXT NOT NULL,
    deadlines TEXT NOT NULL,
    recent_moves TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    activity_at INTEGER NOT NULL,
    finished_at INTEGER,
    saved_at INTEGER NOT NULL
  );
  CREATE TABLE deals (
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    deal_number INTEGER NOT NULL,
    summary TEXT NOT NULL,
    PRIMARY KEY (game_id, deal_number)
  );
  -- Who played each finished game, so a guest's last one is found without reading them all (E4).
  CREATE TABLE finished_players (
    guest_id TEXT NOT NULL,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    finished_at INTEGER NOT NULL,
    PRIMARY KEY (guest_id, game_id)
  );
  CREATE INDEX finished_players_latest ON finished_players(guest_id, finished_at);
  CREATE INDEX finished_players_game ON finished_players(game_id);
  CREATE INDEX games_status ON games(status, finished_at);
  CREATE TABLE codes (
    code TEXT NOT NULL,
    game_id TEXT NOT NULL,
    closed_at INTEGER
  );
  CREATE UNIQUE INDEX codes_open ON codes(code) WHERE closed_at IS NULL;
  CREATE INDEX codes_game ON codes(game_id);
`;

const timer = z.union([z.object({ at: z.number() }), z.object({ left: z.number().min(0) })]);
const seat = z.literal([0, 1, 2, 3]);
const member = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('person'),
    guestId: z.string(),
    name: z.string(),
    takenOver: z.boolean(),
    left: z.boolean(),
    takeover: timer.nullable(),
  }),
  z.object({ kind: z.literal('computer') }),
]);
const rowSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(['lobby', 'playing', 'finished']),
  version: z.int().min(0),
  turnVersion: z.int().min(0),
  options: optionsSchema,
  limits: limitsSchema,
  seats: z.array(member).min(1).max(4),
  deadlines: z.object({
    paused: z.boolean(),
    step: z
      .object({
        kind: z.enum(['deal', 'pass', 'bot', 'person']),
        seat: seat.nullable(),
        turnVersion: z.int(),
        timer,
        handovers: z.int().min(0),
        topUps: z.int().min(0),
        personLeftMs: z.number().min(0).nullable(),
      })
      .nullable(),
  }),
  recentMoves: z.array(z.object({ seat, moveId: z.string() })),
  createdAt: z.number(),
  activityAt: z.number(),
  finishedAt: z.number().nullable(),
  savedAt: z.number(),
});

type Row = Record<string, string | number | null>;

function readRecord(row: Row): GameRecord {
  const json = (column: string): unknown => JSON.parse(row[column] as string);
  const { deadlines, ...record } = rowSchema.parse({
    id: row.id,
    code: row.code,
    status: row.status,
    version: row.version,
    turnVersion: row.turn_version,
    options: json('options'),
    limits: json('limits'),
    seats: json('seats'),
    deadlines: json('deadlines'),
    recentMoves: json('recent_moves') as { seat: Seat; moveId: string }[],
    createdAt: row.created_at,
    activityAt: row.activity_at,
    finishedAt: row.finished_at,
    savedAt: row.saved_at,
  });
  const state = json('state');
  const game = state === null ? null : loadGame(state); // TR5
  const lobby = record.status === 'lobby';
  if (lobby !== (game === null) || (!lobby && record.seats.length !== 4)) {
    throw new Error('Saved game does not match its status');
  }
  return { ...record, ...deadlines, game };
}

export interface SqliteStorage extends Storage {
  /** The durability settings of the connection in use (TR20). */
  settings(): { journalMode: string; synchronous: number };
}

export function sqliteStorage(dataDir: string, log: Log): SqliteStorage {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'lora.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');

  const transaction = <T>(run: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  };

  const { user_version: found } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (found === 0) {
    transaction(() => db.exec(`${TABLES} PRAGMA user_version = ${DATABASE_VERSION};`));
  } else if (found > DATABASE_VERSION) {
    log('warn', 'newerDatabase', { found, supported: DATABASE_VERSION });
  }

  const statements = {
    createGuest: db.prepare('INSERT INTO guests (id, token_hash, name, language, used_at) VALUES (?, ?, ?, ?, ?)'),
    findGuest: db.prepare('SELECT id, name, language, used_at AS usedAt FROM guests WHERE token_hash = ?'),
    updateGuest: db.prepare('UPDATE guests SET name = ?, language = ?, used_at = ? WHERE id = ?'),
    saveGame: db.prepare(`
      INSERT INTO games (id, code, status, version, turn_version, options, limits, seats, state,
        deadlines, recent_moves, created_at, activity_at, finished_at, saved_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET status = excluded.status, version = excluded.version,
        turn_version = excluded.turn_version, options = excluded.options, limits = excluded.limits,
        seats = excluded.seats, state = excluded.state, deadlines = excluded.deadlines,
        recent_moves = excluded.recent_moves, activity_at = excluded.activity_at,
        finished_at = excluded.finished_at, saved_at = excluded.saved_at`),
    saveDeal: db.prepare('INSERT OR REPLACE INTO deals (game_id, deal_number, summary) VALUES (?, ?, ?)'),
    takeCode: db.prepare('INSERT INTO codes (code, game_id) VALUES (?, ?) ON CONFLICT DO NOTHING'),
    closeCode: db.prepare('UPDATE codes SET closed_at = ? WHERE game_id = ? AND closed_at IS NULL'),
    deleteGame: db.prepare('DELETE FROM games WHERE id = ?'),
    loadGames: db.prepare("SELECT * FROM games WHERE status != 'finished'"),
    loadGame: db.prepare('SELECT * FROM games WHERE id = ?'),
    addPlayer: db.prepare(
      'INSERT OR IGNORE INTO finished_players (guest_id, game_id, finished_at) VALUES (?, ?, ?)',
    ),
    lastFinished: db.prepare(
      'SELECT game_id AS gameId FROM finished_players WHERE guest_id = ? ORDER BY finished_at DESC LIMIT 1',
    ),
    purgeGames: db.prepare("DELETE FROM games WHERE status = 'finished' AND finished_at < ?"),
    findCode: db.prepare(
      'SELECT game_id AS gameId, closed_at AS closedAt FROM codes WHERE code = ? ORDER BY closed_at IS NULL DESC, closed_at DESC LIMIT 1',
    ),
    purgeCodes: db.prepare('DELETE FROM codes WHERE closed_at < ?'),
    purgeGuests: db.prepare('DELETE FROM guests WHERE used_at < ?'),
  };

  const writeGame = (record: GameRecord): void => {
    statements.saveGame.run(
      record.id,
      record.code,
      record.status,
      record.version,
      record.turnVersion,
      JSON.stringify(record.options),
      JSON.stringify(record.limits),
      JSON.stringify(record.seats),
      JSON.stringify(record.game),
      JSON.stringify({ paused: record.paused, step: record.step }),
      JSON.stringify(record.recentMoves),
      record.createdAt,
      record.activityAt,
      record.finishedAt,
      record.savedAt,
    );
    if (record.status !== 'finished') return;
    for (const member of record.seats) {
      if (member.kind === 'person') statements.addPlayer.run(member.guestId, record.id, record.finishedAt);
    }
  };

  const stored = (row: Row): StoredGame => ({ id: String(row.id), read: () => readRecord(row) });

  return {
    createGuest(guest, tokenHash) {
      statements.createGuest.run(guest.id, tokenHash, guest.name, guest.language, guest.usedAt);
    },
    findGuest(tokenHash) {
      const row = statements.findGuest.get(tokenHash);
      return row === undefined ? undefined : ({ ...row } as unknown as Guest);
    },
    updateGuest(guest) {
      statements.updateGuest.run(guest.name, guest.language, guest.usedAt, guest.id);
    },
    insertGame(record) {
      return transaction(() => {
        if (statements.takeCode.run(record.code, record.id).changes === 0) return 'codeTaken';
        writeGame(record);
        return 'ok';
      });
    },
    saveGame(record, newDeals: readonly DealSummary[]) {
      transaction(() => {
        writeGame(record);
        for (const deal of newDeals) statements.saveDeal.run(record.id, deal.dealNumber, JSON.stringify(deal));
        if (record.status === 'finished') statements.closeCode.run(record.savedAt, record.id);
      });
    },
    saveGames(records) {
      transaction(() => {
        for (const record of records) writeGame(record);
      });
    },
    deleteGame(gameId, now) {
      transaction(() => {
        statements.closeCode.run(now, gameId);
        statements.deleteGame.run(gameId);
      });
    },
    loadGames: () => (statements.loadGames.all() as Row[]).map(stored),
    loadGame(gameId) {
      const row = statements.loadGame.get(gameId) as Row | undefined;
      return row === undefined ? undefined : stored(row);
    },
    lastFinished(guestId) {
      return (statements.lastFinished.get(guestId) as { gameId: string } | undefined)?.gameId;
    },
    settings() {
      const read = (pragma: string) => Object.values(db.prepare(`PRAGMA ${pragma}`).get() ?? {})[0];
      return { journalMode: String(read('journal_mode')), synchronous: Number(read('synchronous')) };
    },
    findCode(code) {
      const row = statements.findCode.get(code) as { gameId: string; closedAt: number | null } | undefined;
      return row === undefined ? undefined : { gameId: row.gameId, closed: row.closedAt !== null };
    },
    purge(now) {
      statements.purgeGames.run(now - FINISHED_KEEP_MS);
      statements.purgeCodes.run(now - 30 * DAY_MS);
      statements.purgeGuests.run(now - 365 * DAY_MS);
    },
    close: () => db.close(),
  };
}
