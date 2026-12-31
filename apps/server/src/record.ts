// One game as the server holds it in memory and saves it.
import type { Limits } from '@lora/protocol';
import type { GameState, Options, Seat } from '@lora/rules';

/** A deadline that is running (`at`, epoch ms) or stopped with time left (TR30). */
export type Timer = { readonly at: number } | { readonly left: number };

/**
 * The one automatic action a game is waiting for: the next deal, a forced Lora pass, a computer's
 * move, or a person's time limit (TR25).
 */
export interface Step {
  kind: 'deal' | 'pass' | 'bot' | 'person';
  /** Null only for a deal. */
  seat: Seat | null;
  /** The turn it belongs to; see GameRecord.turnVersion. */
  turnVersion: number;
  timer: Timer;
  /** How often a computer has taken the seat over from its person during this turn. */
  handovers: number;
  /** What the person had left when the computer took over, to give back on return (TR30). */
  personLeftMs: number | null;
  /** How often a reconnection has added time to this turn; see MAX_TOP_UPS. */
  topUps: number;
}

export interface Person {
  kind: 'person';
  guestId: string;
  name: string;
  /** A computer plays the seat until the person returns (N9, Q7). */
  takenOver: boolean;
  /** Left on purpose mid-game (Q7). The guest may return, or start another game. */
  left: boolean;
  /** Runs while the person is disconnected (N9). */
  takeover: Timer | null;
}

export type Member = Person | { kind: 'computer' };

export interface GameRecord {
  readonly id: string;
  readonly code: string;
  status: 'lobby' | 'playing' | 'finished';
  options: Options;
  limits: Limits;
  /** In a lobby, the people in join order, creator first. From the start, exactly four seats. */
  seats: Member[];
  /** Null in a lobby. */
  game: GameState | null;
  /** Rises with every saved change. */
  version: number;
  /**
   * The version at which the rules state last changed. A move is current if the app saw a version
   * from then on, so that someone else's reconnect does not make it stale (TR13).
   */
  turnVersion: number;
  step: Step | null;
  /** Nobody is connected, so every clock is stopped (Q1, TR30). */
  paused: boolean;
  recentMoves: { seat: Seat; moveId: string }[];
  createdAt: number;
  activityAt: number;
  finishedAt: number | null;
  savedAt: number;
}

export const DAY_MS = 86_400_000;
/** Q1: expiry without activity. */
export const EXPIRY_MS = 7 * DAY_MS;
/** How long a finished game is kept. */
export const FINISHED_KEEP_MS = 30 * DAY_MS;

export function isExpired(record: GameRecord, now: number): boolean {
  return record.finishedAt === null
    ? now - record.activityAt > EXPIRY_MS
    : now - record.finishedAt > FINISHED_KEEP_MS;
}

export function seatOf(record: GameRecord, guestId: string): Seat | null {
  const seat = record.seats.findIndex((member) => member.kind === 'person' && member.guestId === guestId);
  return seat < 0 ? null : (seat as Seat);
}

/** A copy that can be changed freely. The rules state is immutable and is shared. */
export function draftOf(record: GameRecord): GameRecord {
  return {
    ...record,
    seats: record.seats.map((member) => ({ ...member })),
    step: record.step === null ? null : { ...record.step },
    recentMoves: [...record.recentMoves],
  };
}
