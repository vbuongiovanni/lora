// One pure function per contract, fed with summary counts so any case can be scored directly.
import { KING_OF_HEARTS, rankOf, RANK, SUIT, suitOf } from './cards.ts';
import { perSeat, SEATS, type Contract, type LoraMove, type Options, type PerSeat, type Seat, type Trick } from './types.ts';

/** P1, O1 */
export function scorePlus(tricksTaken: PerSeat<number>, options: Pick<Options, 'plusPenalty'>): PerSeat<number> {
  return perSeat((seat) => {
    const taken = tricksTaken[seat];
    if (taken === 0) return options.plusPenalty ? 8 : 0;
    return -taken;
  });
}

/** P2, O2 */
export function scoreMinus(tricksTaken: PerSeat<number>, options: Pick<Options, 'minusBonus'>): PerSeat<number> {
  return perSeat((seat) => {
    const taken = tricksTaken[seat];
    if (taken === 0) return options.minusBonus ? -8 : 0;
    return taken;
  });
}

/** P3, P4 */
export function scoreKupe(heartsTaken: PerSeat<number>): PerSeat<number> {
  return perSeat((seat) => (heartsTaken[seat] === 8 ? -8 : heartsTaken[seat]));
}

/** P5 */
export function scoreDame(queensTaken: PerSeat<number>): PerSeat<number> {
  return perSeat((seat) => 2 * queensTaken[seat]);
}

export interface KraljKupaResult {
  readonly kingTakenBy: Seat;
  readonly lastTrickWonBy: Seat;
  /** The K of hearts was in the last trick, so both seats above are the same. */
  readonly kingInLastTrick: boolean;
}

/** P6, P7, O3. A king taken early by the last-trick winner stays at 8 (X3). */
export function scoreKraljKupa(
  result: KraljKupaResult,
  options: Pick<Options, 'kingLastTrick'>,
): PerSeat<number> {
  return perSeat((seat) => {
    const king = seat === result.kingTakenBy;
    if (king && result.kingInLastTrick && options.kingLastTrick) return 16;
    return (king ? 4 : 0) + (seat === result.lastTrickWonBy ? 4 : 0);
  });
}

/** P8-P10. The seat with no cards left went out. */
export function scoreLora(cardsLeft: PerSeat<number>, passes: PerSeat<number>): PerSeat<number> {
  return perSeat((seat) => {
    if (cardsLeft[seat] === 0) return passes[seat] === 0 ? -8 : 0;
    return passes[seat] + cardsLeft[seat];
  });
}

/** Pass points so far in a Lora deal (L7). */
export function countPasses(moves: readonly LoraMove[]): PerSeat<number> {
  const passes: [number, number, number, number] = [0, 0, 0, 0];
  for (const move of moves) {
    if (move.card === null) passes[move.seat]++;
  }
  return passes;
}

export interface TrickCounts {
  readonly tricks: PerSeat<number>;
  readonly hearts: PerSeat<number>;
  readonly queens: PerSeat<number>;
  readonly kingTakenBy: Seat | null;
  /** Index into the tricks of the one holding the K of hearts. */
  readonly kingTrick: number | null;
}

/** What each seat has taken. A card counts for the trick's winner, whoever played it (X5). */
export function countTricks(completed: readonly Trick[]): TrickCounts {
  const tricks: [number, number, number, number] = [0, 0, 0, 0];
  const hearts: [number, number, number, number] = [0, 0, 0, 0];
  const queens: [number, number, number, number] = [0, 0, 0, 0];
  let kingTakenBy: Seat | null = null;
  let kingTrick: number | null = null;
  completed.forEach(({ plays, winner }, index) => {
    tricks[winner]++;
    for (const { card } of plays) {
      if (suitOf(card) === SUIT.hearts) hearts[winner]++;
      if (rankOf(card) === RANK.queen) queens[winner]++;
      if (card === KING_OF_HEARTS) {
        kingTakenBy = winner;
        kingTrick = index;
      }
    }
  });
  return { tricks, hearts, queens, kingTakenBy, kingTrick };
}

/** Deal scores of a finished trick contract. */
export function scoreTricks(
  contract: Exclude<Contract, 'lora'>,
  completed: readonly Trick[],
  options: Options,
): PerSeat<number> {
  const counts = countTricks(completed);
  switch (contract) {
    case 'plus':
      return scorePlus(counts.tricks, options);
    case 'minus':
      return scoreMinus(counts.tricks, options);
    case 'kupe':
      return scoreKupe(counts.hearts);
    case 'dame':
      return scoreDame(counts.queens);
    case 'kraljKupa': {
      const last = completed[7];
      if (last === undefined || counts.kingTakenBy === null) {
        throw new RangeError('Kralj kupa is scored only after all eight tricks (T7)');
      }
      return scoreKraljKupa(
        { kingTakenBy: counts.kingTakenBy, lastTrickWonBy: last.winner, kingInLastTrick: counts.kingTrick === 7 },
        options,
      );
    }
  }
}

/** P11, O4: adds a deal's scores, then applies the rule of 50 (after every deal, so also the last: X7). */
export function addDealScores(
  totals: PerSeat<number>,
  scores: PerSeat<number>,
  options: Pick<Options, 'ruleOf50'>,
): { totals: PerSeat<number>; reset: Seat[] } {
  const reset = SEATS.filter((seat) => options.ruleOf50 && totals[seat] + scores[seat] === 50);
  return {
    totals: perSeat((seat) => (reset.includes(seat) ? 0 : totals[seat] + scores[seat])),
    reset,
  };
}

export interface Standing {
  readonly seat: Seat;
  readonly total: number;
  /** 1 is best; tied seats share a place. */
  readonly place: number;
}

/** E2-E4: all four seats, lowest total first. */
export function rankSeats(totals: PerSeat<number>): Standing[] {
  return SEATS.map((seat) => ({
    seat,
    total: totals[seat],
    place: 1 + totals.filter((other) => other < totals[seat]).length,
  })).sort((a, b) => a.place - b.place || a.seat - b.seat);
}

/** E3: everyone tied on the lowest total wins. */
export function winningSeats(totals: PerSeat<number>): Seat[] {
  const lowest = Math.min(...totals);
  return SEATS.filter((seat) => totals[seat] === lowest);
}
