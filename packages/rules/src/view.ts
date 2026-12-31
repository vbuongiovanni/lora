import type { Card } from './cards.ts';
import { illegalCardReason } from './play.ts';
import { countPasses, countTricks, scoreDame } from './scoring.ts';
import {
  perSeat,
  type Contract,
  type DealState,
  type DealSummary,
  type GameState,
  type IllegalReason,
  type LoraMove,
  type Options,
  type PerSeat,
  type Phase,
  type Seat,
  type Table,
  type Trick,
} from './types.ts';

export interface DealView extends Table {
  readonly dealer: Seat;
  readonly chooser: Seat;
  readonly turn: Seat;
  /** This seat's cards only. */
  readonly hand: readonly Card[];
  readonly handSizes: PerSeat<number>;
  /** Public history of this deal, in order (B2, Q3). */
  readonly tricks: readonly Trick[];
  readonly loraMoves: readonly LoraMove[];
  /**
   * Points taken so far in this deal (B2). End-of-deal adjustments (options O1 to O3, going out,
   * cards left) are not included; a finished deal's real scores are in history.
   */
  readonly points: PerSeat<number>;
}

/** Everything one seat may know (A7, TR4). */
export interface SeatView {
  readonly schemaVersion: GameState['schemaVersion'];
  readonly seat: Seat;
  readonly options: Options;
  readonly phase: Phase;
  readonly dealer: Seat;
  readonly totals: PerSeat<number>;
  readonly contractsLeft: PerSeat<readonly Contract[]>;
  /** Finished deals, for the final screen (E4). */
  readonly history: readonly DealSummary[];
  readonly deal: DealView | null;
}

function pointsSoFar(deal: DealState): PerSeat<number> {
  const counts = countTricks(deal.tricks);
  switch (deal.contract) {
    case null:
      return [0, 0, 0, 0];
    case 'plus':
      return perSeat((seat) => (counts.tricks[seat] === 0 ? 0 : -counts.tricks[seat]));
    case 'minus':
      return counts.tricks;
    case 'kupe':
      // Shows -8 once one seat holds all eight hearts (P4).
      return perSeat((seat) => (counts.hearts[seat] === 8 ? -8 : counts.hearts[seat]));
    case 'dame':
      return scoreDame(counts.queens);
    case 'kraljKupa':
      return perSeat(
        (seat) => (counts.kingTakenBy === seat ? 4 : 0) + (deal.tricks[7]?.winner === seat ? 4 : 0),
      );
    case 'lora':
      return countPasses(deal.loraMoves);
  }
}

function viewDeal(deal: DealState, seat: Seat): DealView {
  // Fields are listed one by one so that nothing added to DealState leaks by default.
  return {
    dealer: deal.dealer,
    chooser: deal.chooser,
    turn: deal.turn,
    contract: deal.contract,
    hand: deal.hands[seat].slice(),
    handSizes: perSeat((other) => deal.hands[other].length),
    trick: deal.trick.slice(),
    tricks: deal.tricks.slice(),
    loraMoves: deal.loraMoves.slice(),
    startRank: deal.startRank,
    columns: deal.columns,
    points: pointsSoFar(deal),
  };
}

export function viewFor(state: GameState, seat: Seat): SeatView {
  return {
    schemaVersion: state.schemaVersion,
    seat,
    options: state.options,
    phase: state.phase,
    dealer: state.dealer,
    totals: state.totals,
    contractsLeft: state.contractsLeft,
    history: state.history,
    deal: state.deal === null ? null : viewDeal(state.deal, seat),
  };
}

export type LegalMoves =
  /** Not this seat's turn to play a card: highlight and darken nothing (A12). */
  | { readonly yourTurn: false }
  | {
      readonly yourTurn: true;
      readonly legal: readonly Card[];
      readonly illegal: readonly { readonly card: Card; readonly reason: IllegalReason }[];
      /** True only in the Lora contract with no playable card (L7). */
      readonly mustPass: boolean;
    };

/** Needs only the seat's view, so the app and the server run the same check (TR3). */
export function legalMoves(view: SeatView): LegalMoves {
  const { deal } = view;
  if (view.phase !== 'playing' || deal === null || deal.turn !== view.seat) return { yourTurn: false };
  const legal: Card[] = [];
  const illegal: { card: Card; reason: IllegalReason }[] = [];
  for (const card of deal.hand) {
    const reason = illegalCardReason(deal, deal.hand, card);
    if (reason === null) legal.push(card);
    else illegal.push({ card, reason });
  }
  return { yourTurn: true, legal, illegal, mustPass: legal.length === 0 };
}
