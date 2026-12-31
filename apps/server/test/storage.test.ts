// The SQLite storage (TR20, TR21, TR24, TR31).
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { DealSummary } from '@lora/rules';
import { sqliteStorage } from '../src/sqlite.ts';
import { lobby, start, tempDir } from './helpers.ts';

it('saves in WAL mode, one transaction per change, with one open game per code', async () => {
  const test = await start();
  const { host, game } = await lobby(test, 1);
  const record = test.server.games.peek(game.gameId)!;
  await test.server.close();

  const storage = sqliteStorage(test.dataDir, () => {});
  const other = { ...record, id: '11111111-1111-1111-1111-111111111111' };
  expect(storage.insertGame(other)).toBe('codeTaken');
  expect(storage.loadGames()).toHaveLength(1);

  // A failure on a later statement takes back the earlier ones.
  const badDeal = { dealNumber: null } as unknown as DealSummary;
  expect(() => storage.saveGame({ ...record, version: 99 }, [badDeal])).toThrow();
  expect(storage.loadGames()[0]!.read().version).toBe(record.version);

  storage.deleteGame(record.id, record.savedAt);
  expect(storage.findCode(record.code)).toEqual({ gameId: record.id, closed: true });
  expect(storage.insertGame(other)).toBe('ok');
  expect(storage.findCode(record.code)).toEqual({ gameId: other.id, closed: false });
  storage.close();

  const db = new DatabaseSync(join(test.dataDir, 'lora.db'));
  expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();
  expect(tables.map((row) => row.name)).toEqual(['codes', 'deals', 'finished_players', 'games', 'guests']);
  // Only a hash of the token is stored.
  expect(JSON.stringify(db.prepare('SELECT * FROM guests').all())).not.toContain(host.token);
  db.close();
});

it('writes through to disk on the connection the server uses (TR20)', () => {
  const storage = sqliteStorage(tempDir(), () => {});
  expect(storage.settings()).toEqual({ journalMode: 'wal', synchronous: 2 }); // 2 is FULL.
  storage.close();
});

it('saves several games in one transaction', async () => {
  const test = await start();
  const first = await lobby(test, 1);
  const second = await lobby(test, 1);
  const records = [first, second].map(({ game }) => test.server.games.peek(game.gameId)!);
  await test.server.close();
  const storage = sqliteStorage(test.dataDir, () => {});
  const bad = { ...records[1]!, createdAt: null as unknown as number, id: 'x' };
  expect(() => storage.saveGames([{ ...records[0]!, version: 99 }, bad])).toThrow();
  const versions = () => storage.loadGames().map((stored) => stored.read().version);
  expect(versions()).toEqual(records.map((record) => record.version));
  storage.saveGames(records.map((record) => ({ ...record, version: 99 })));
  expect(versions()).toEqual([99, 99]);
  storage.close();
});

it('refuses a database directory it cannot use', () => {
  expect(() => sqliteStorage(join(tempDir(), 'missing', '\0'), () => {})).toThrow();
});
