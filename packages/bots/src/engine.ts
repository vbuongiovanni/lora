// The playout engine: the same rules as packages/rules, on bitmasks and without allocating.
// test/engine.test.ts holds it to packages/rules.
import { CONTRACTS, type Contract } from '@lora/rules';
import { HEARTS, KING_OF_HEARTS_BIT, popCount, QUEENS } from './bits.ts';
import type { ScoringOptions } from './types.ts';

export const PLUS = 0;
export const MINUS = 1;
export const KUPE = 2;
export const DAME = 3;
export const KRALJ = 4;
export const LORA = 5;

export function contractIndex(contract: Contract): number {
  return CONTRACTS.indexOf(contract);
}

export class Sim {
  contract = PLUS;
  turn = 0;
  over = false;
  /** Cards still held, one mask per seat. */
  readonly hands = new Int32Array(4);
  /** Every card played in this deal, including the trick in progress. */
  played = 0;

  // The trick in progress.
  trickCount = 0;
  ledSuit = 0;
  best = 0;
  bestSeat = 0;
  trickMask = 0;

  // What has been taken.
  tricksDone = 0;
  readonly won = new Uint8Array(4);
  readonly hearts = new Uint8Array(4);
  readonly queens = new Uint8Array(4);
  kingTaker = -1;
  kingTrick = -1;
  lastWinner = -1;

  // The Lora contract.
  startRank = -1;
  readonly columns = new Uint8Array(4);
  /** The next card of each column that is not full. Meaningless until the start rank is set. */
  open = 0;
  readonly passes = new Uint8Array(4);

  private plusNone = 0;
  private minusNone = 0;
  private kingLastScore = 8;

  /** Starts an empty deal. The caller fills `hands`. */
  reset(contract: number, options: ScoringOptions, leader: number): void {
    this.contract = contract;
    this.plusNone = options.plusPenalty ? 8 : 0;
    this.minusNone = options.minusBonus ? -8 : 0;
    this.kingLastScore = options.kingLastTrick ? 16 : 8;
    this.turn = leader;
    this.over = false;
    this.hands.fill(0);
    this.played = 0;
    this.trickCount = 0;
    this.ledSuit = 0;
    this.best = 0;
    this.bestSeat = 0;
    this.trickMask = 0;
    this.tricksDone = 0;
    this.won.fill(0);
    this.hearts.fill(0);
    this.queens.fill(0);
    this.kingTaker = -1;
    this.kingTrick = -1;
    this.lastWinner = -1;
    this.startRank = -1;
    this.columns.fill(0);
    this.open = 0;
    this.passes.fill(0);
  }

  copyFrom(source: Sim): void {
    this.contract = source.contract;
    this.plusNone = source.plusNone;
    this.minusNone = source.minusNone;
    this.kingLastScore = source.kingLastScore;
    this.turn = source.turn;
    this.over = source.over;
    this.played = source.played;
    this.trickCount = source.trickCount;
    this.ledSuit = source.ledSuit;
    this.best = source.best;
    this.bestSeat = source.bestSeat;
    this.trickMask = source.trickMask;
    this.tricksDone = source.tricksDone;
    this.kingTaker = source.kingTaker;
    this.kingTrick = source.kingTrick;
    this.lastWinner = source.lastWinner;
    this.startRank = source.startRank;
    this.open = source.open;
    for (let seat = 0; seat < 4; seat++) {
      this.hands[seat] = source.hands[seat]!;
      this.won[seat] = source.won[seat]!;
      this.hearts[seat] = source.hearts[seat]!;
      this.queens[seat] = source.queens[seat]!;
      this.columns[seat] = source.columns[seat]!;
      this.passes[seat] = source.passes[seat]!;
    }
  }

  /** The cards the seat to play may play. Empty only when it must pass. */
  legal(): number {
    const hand = this.hands[this.turn]!;
    if (this.contract === LORA) return this.startRank < 0 ? hand : hand & this.open;
    if (this.trickCount === 0) return hand;
    const following = hand & (0xff << (this.ledSuit << 3));
    return following !== 0 ? following : hand;
  }

  /** Plays a card that `legal` allows. It is not checked. */
  play(card: number): void {
    const bit = 1 << card;
    const seat = this.turn;
    this.hands[seat] = this.hands[seat]! & ~bit;
    this.played |= bit;

    if (this.contract === LORA) {
      if (this.startRank < 0) {
        this.startRank = card & 7;
        this.open = 0x01010101 << this.startRank;
      }
      const suit = card >> 3;
      const placed = this.columns[suit]! + 1;
      this.columns[suit] = placed;
      this.open &= ~bit;
      if (placed < 8) this.open |= 1 << ((suit << 3) + ((this.startRank + placed) & 7));
      if (this.hands[seat] === 0) this.over = true;
      else this.turn = (seat + 1) & 3;
      return;
    }

    if (this.trickCount === 0) {
      this.ledSuit = card >> 3;
      this.best = card;
      this.bestSeat = seat;
      this.trickMask = bit;
    } else {
      this.trickMask |= bit;
      if (card >> 3 === this.ledSuit && card > this.best) {
        this.best = card;
        this.bestSeat = seat;
      }
    }
    if (++this.trickCount < 4) {
      this.turn = (seat + 1) & 3;
      return;
    }

    const winner = this.bestSeat;
    const taken = this.trickMask;
    this.won[winner] = this.won[winner]! + 1;
    if ((taken & HEARTS) !== 0) this.hearts[winner] = this.hearts[winner]! + popCount(taken & HEARTS);
    if ((taken & QUEENS) !== 0) this.queens[winner] = this.queens[winner]! + popCount(taken & QUEENS);
    if ((taken & KING_OF_HEARTS_BIT) !== 0) {
      this.kingTaker = winner;
      this.kingTrick = this.tricksDone;
    }
    this.lastWinner = winner;
    this.tricksDone++;
    this.trickCount = 0;
    this.trickMask = 0;
    this.turn = winner;
    // T7, T8. Between tricks, every heart or Queen played has been taken.
    this.over =
      this.tricksDone === 8 ||
      (this.contract === KUPE && (this.played & HEARTS) === HEARTS) ||
      (this.contract === DAME && (this.played & QUEENS) === QUEENS);
  }

  pass(): void {
    const seat = this.turn;
    this.passes[seat] = this.passes[seat]! + 1;
    this.turn = (seat + 1) & 3;
  }

  /** The seat's deal score, once `over`. */
  score(seat: number): number {
    switch (this.contract) {
      case PLUS:
        return this.won[seat] === 0 ? this.plusNone : -this.won[seat]!;
      case MINUS:
        return this.won[seat] === 0 ? this.minusNone : this.won[seat]!;
      case KUPE:
        return this.hearts[seat] === 8 ? -8 : this.hearts[seat]!;
      case DAME:
        return 2 * this.queens[seat]!;
      case KRALJ: {
        const king = this.kingTaker === seat;
        if (king && this.kingTrick === 7 && this.kingLastScore === 16) return 16;
        return (king ? 4 : 0) + (this.lastWinner === seat ? 4 : 0);
      }
      default: {
        const left = popCount(this.hands[seat]!);
        if (left === 0) return this.passes[seat] === 0 ? -8 : 0;
        return this.passes[seat]! + left;
      }
    }
  }
}
