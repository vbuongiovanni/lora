// Deals the unseen cards to the other seats (TR36, TR37). The result is uniform over every deal that
// fits the hand sizes and what each seat is known not to hold (B9, Q3). It never retries: a table of
// how many ways the remaining cards can be dealt gives each card's exact share for each seat.
import type { Prng } from './random.ts';

const MAX_CARDS = 25;
const MAX_HELD = 9;
const STRIDE = MAX_HELD * MAX_HELD;

export class Sampler {
  private readonly cards = new Uint8Array(32);
  /** Bit i: opponent i may hold this card. */
  private readonly allowed = new Uint8Array(32);
  private count = 0;
  private need0 = 0;
  private need1 = 0;
  private need2 = 0;
  /** ways[card][need0][need1]: deals of the cards from `card` on. The third need follows from the other two. */
  private readonly ways = new Float64Array(MAX_CARDS * STRIDE);

  /**
   * `unseen` is a card mask, `need` the hand size of three opponents, and `excluded` the cards each of
   * them cannot hold. Throws if no deal fits, which a real view never causes.
   */
  prepare(unseen: number, need: readonly number[], excluded: readonly number[]): void {
    let count = 0;
    for (let card = 0; card < 32; card++) {
      if ((unseen & (1 << card)) === 0) continue;
      this.cards[count] = card;
      let allowed = 0;
      for (let i = 0; i < 3; i++) if ((excluded[i]! & (1 << card)) === 0) allowed |= 1 << i;
      this.allowed[count] = allowed;
      count++;
    }
    this.count = count;
    [this.need0 = 0, this.need1 = 0, this.need2 = 0] = need;
    if (this.need0 + this.need1 + this.need2 !== count || count >= MAX_CARDS) {
      throw new RangeError(`${count} unseen cards do not fit hands of ${need.join(', ')}`);
    }

    const ways = this.ways;
    ways.fill(0);
    ways[count * STRIDE] = 1;
    for (let card = count - 1; card >= 0; card--) {
      const may = this.allowed[card]!;
      const left = count - card;
      for (let a = 0; a <= this.need0; a++) {
        for (let b = 0; b <= this.need1; b++) {
          const c = left - a - b;
          if (c < 0 || c > this.need2) continue;
          const next = (card + 1) * STRIDE;
          let total = 0;
          if (a > 0 && (may & 1) !== 0) total += ways[next + (a - 1) * MAX_HELD + b]!;
          if (b > 0 && (may & 2) !== 0) total += ways[next + a * MAX_HELD + b - 1]!;
          if (c > 0 && (may & 4) !== 0) total += ways[next + a * MAX_HELD + b]!;
          ways[card * STRIDE + a * MAX_HELD + b] = total;
        }
      }
    }
    if (ways[this.need0 * MAX_HELD + this.need1] === 0) {
      throw new RangeError('no deal fits what the other seats are known not to hold');
    }
  }

  /** Writes one random deal as three card masks. */
  draw(prng: Prng, out: Int32Array): void {
    const ways = this.ways;
    let a = this.need0;
    let b = this.need1;
    let hand0 = 0;
    let hand1 = 0;
    let hand2 = 0;
    for (let card = 0; card < this.count; card++) {
      const may = this.allowed[card]!;
      const next = (card + 1) * STRIDE;
      let pick = (prng.next() / 0x100000000) * ways[card * STRIDE + a * MAX_HELD + b]!;
      const bit = 1 << this.cards[card]!;
      if (a > 0 && (may & 1) !== 0) {
        pick -= ways[next + (a - 1) * MAX_HELD + b]!;
        if (pick < 0) {
          hand0 |= bit;
          a--;
          continue;
        }
      }
      if (b > 0 && (may & 2) !== 0) {
        pick -= ways[next + a * MAX_HELD + b - 1]!;
        if (pick < 0) {
          hand1 |= bit;
          b--;
          continue;
        }
      }
      hand2 |= bit;
    }
    out[0] = hand0;
    out[1] = hand1;
    out[2] = hand2;
  }
}
