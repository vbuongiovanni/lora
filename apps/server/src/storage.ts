// Storage behind a small interface (TR22), so that another database can replace SQLite.
import type { Language } from '@lora/protocol';
import type { DealSummary } from '@lora/rules';
import type { GameRecord } from './record.ts';

export interface Guest {
  id: string;
  name: string;
  language: Language;
  usedAt: number;
}

export interface StoredGame {
  id: string;
  /** Parses and checks the saved game. Throws if it cannot be read. */
  read(): GameRecord;
}

export interface Storage {
  createGuest(guest: Guest, tokenHash: string): void;
  findGuest(tokenHash: string): Guest | undefined;
  updateGuest(guest: Guest): void;
  /** Saves a new game and takes its code. 'codeTaken' if an open game has it (TR24). */
  insertGame(record: GameRecord): 'ok' | 'codeTaken';
  /** One transaction (TR21): the game, any newly finished deals, and the code once it ends. */
  saveGame(record: GameRecord, newDeals: readonly DealSummary[]): void;
  /** Several games in one transaction, for stopping. */
  saveGames(records: readonly GameRecord[]): void;
  /** Removes the game and closes its code. */
  deleteGame(gameId: string, now: number): void;
  /** The unfinished games. */
  loadGames(): StoredGame[];
  loadGame(gameId: string): StoredGame | undefined;
  /** The guest's most recently finished game that is still kept. */
  lastFinished(guestId: string): string | undefined;
  /** The open game with this code, or else the latest one that had it (N15). */
  findCode(code: string): { gameId: string; closed: boolean } | undefined;
  /** Drops games finished 30 days ago, old closed codes and guests unused for 12 months. */
  purge(now: number): void;
  close(): void;
}
