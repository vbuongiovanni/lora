import type { Card, Rank } from './cards.ts';

/** Seats are in turn order: seat + 1 is the player to the left (S6). */
export type Seat = 0 | 1 | 2 | 3;
export type PerSeat<T> = readonly [T, T, T, T];

export const SEATS: PerSeat<Seat> = [0, 1, 2, 3];

export function nextSeat(seat: Seat): Seat {
  return ((seat + 1) % 4) as Seat;
}

export function perSeat<T>(value: (seat: Seat) => T): PerSeat<T> {
  return [value(0), value(1), value(2), value(3)];
}

/** C1. 'kraljKupa' is "Kralj kupa i zadnja ruka". */
export const CONTRACTS = ['plus', 'minus', 'kupe', 'dame', 'kraljKupa', 'lora'] as const;
export type Contract = (typeof CONTRACTS)[number];

export const DEALS_PER_GAME = 24;

export interface Options {
  /** O1 */
  readonly plusPenalty: boolean;
  /** O2 */
  readonly minusBonus: boolean;
  /** O3 */
  readonly kingLastTrick: boolean;
  /** O4 */
  readonly ruleOf50: boolean;
}

/** O6: all options start off. */
export const DEFAULT_OPTIONS: Options = Object.freeze({
  plusPenalty: false,
  minusBonus: false,
  kingLastTrick: false,
  ruleOf50: false,
});

export interface CardPlay {
  readonly seat: Seat;
  readonly card: Card;
}

export interface Trick {
  /** Four plays in order; plays[0] led. */
  readonly plays: readonly CardPlay[];
  readonly winner: Seat;
}

/** One turn of the Lora contract. card is null for a pass. */
export interface LoraMove {
  readonly seat: Seat;
  readonly card: Card | null;
}

/** Cards placed in each column, indexed by suit, 0 to 8. */
export type Columns = readonly [number, number, number, number];

/** The public part of a deal that decides which cards may be played. */
export interface Table {
  readonly contract: Contract | null;
  /** The trick in progress. */
  readonly trick: readonly CardPlay[];
  /** Rank that opens every Lora column (L1); null until the first card. */
  readonly startRank: Rank | null;
  readonly columns: Columns;
}

export interface DealState extends Table {
  readonly dealer: Seat;
  readonly chooser: Seat;
  readonly turn: Seat;
  readonly hands: PerSeat<readonly Card[]>;
  /** Completed tricks, in order. */
  readonly tricks: readonly Trick[];
  readonly loraMoves: readonly LoraMove[];
}

export interface DealSummary {
  /** 1 to 24. */
  readonly dealNumber: number;
  readonly dealer: Seat;
  readonly chooser: Seat;
  readonly contract: Contract;
  readonly scores: PerSeat<number>;
  /** Totals after this deal, with the rule of 50 already applied. */
  readonly totals: PerSeat<number>;
  /** Seats whose total the rule of 50 set back to 0 (O4). */
  readonly reset: readonly Seat[];
}

export type Phase = 'awaitingDeal' | 'choosingContract' | 'playing' | 'gameOver';

export const SCHEMA_VERSION = 1;

/** Plain JSON data (TR5). */
export interface GameState {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly options: Options;
  readonly phase: Phase;
  /** Dealer of the deal in progress, or of the next deal when one is awaited. */
  readonly dealer: Seat;
  readonly totals: PerSeat<number>;
  readonly contractsLeft: PerSeat<readonly Contract[]>;
  readonly history: readonly DealSummary[];
  /** The current deal. A finished deal stays here until the next one is dealt. */
  readonly deal: DealState | null;
}

export type Action =
  | { readonly type: 'deal'; readonly deck: readonly Card[] }
  | { readonly type: 'chooseContract'; readonly seat: Seat; readonly contract: Contract }
  | { readonly type: 'playCard'; readonly seat: Seat; readonly card: Card }
  | { readonly type: 'pass'; readonly seat: Seat };

/** Events hold public information only, so every player may receive them (A8). */
export type GameEvent =
  | { readonly type: 'dealStarted'; readonly dealNumber: number; readonly dealer: Seat; readonly chooser: Seat }
  | { readonly type: 'contractChosen'; readonly seat: Seat; readonly contract: Contract; readonly automatic: boolean }
  | { readonly type: 'cardPlayed'; readonly seat: Seat; readonly card: Card }
  | { readonly type: 'passed'; readonly seat: Seat }
  | { readonly type: 'trickWon'; readonly winner: Seat; readonly plays: readonly CardPlay[] }
  | { readonly type: 'dealEnded'; readonly summary: DealSummary }
  | { readonly type: 'gameEnded'; readonly totals: PerSeat<number>; readonly winners: readonly Seat[] };

/** Why a card in hand cannot be played (TR3, A11). */
export type IllegalReason = 'mustFollowSuit' | 'columnNeedsStartRank' | 'notNextInColumn';

export type RuleError =
  | {
      readonly code:
        | 'unknownAction'
        | 'invalidDeck'
        | 'wrongPhase'
        | 'notYourTurn'
        | 'contractUnavailable'
        | 'cardNotInHand'
        | 'passNotAllowed';
    }
  | { readonly code: 'illegalCard'; readonly reason: IllegalReason };

export type ApplyResult =
  | { readonly ok: true; readonly state: GameState; readonly events: readonly GameEvent[] }
  | { readonly ok: false; readonly error: RuleError };
