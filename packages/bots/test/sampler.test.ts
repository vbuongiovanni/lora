import { legalMoves, viewFor, type Contract } from '@lora/rules';
import { describe, expect, it } from 'vitest';
import { maskOf, popCount } from '../src/bits.ts';
import { Sim } from '../src/engine.ts';
import { playInput, seededRandom } from '../src/index.ts';
import { loadPosition } from '../src/knowledge.ts';
import { Prng } from '../src/random.ts';
import { Sampler } from '../src/sampler.ts';
import { card, cards, mustApply, NO_OPTIONS, position, randomMove, startDeal } from './helpers.ts';

/** Plays random deals and checks every position: the samples fit, and the true deal is never ruled out. */
function checkPositions(contract: Contract | undefined, seed: number, games: number) {
  const random = seededRandom(seed);
  const prng = new Prng(seed);
  const sim = new Sim();
  const sampler = new Sampler();
  const out = new Int32Array(3);
  const seen = { voids: 0, positions: 0 };
  for (let game = 0; game < games; game++) {
    let state = startDeal(random, contract);
    while (state.phase === 'playing') {
      const deal = state.deal!;
      const seat = deal.turn;
      const moves = legalMoves(viewFor(state, seat));
      if (moves.yourTurn && !moves.mustPass) {
        const { unseen, excluded } = loadPosition(sim, playInput(viewFor(state, seat)));
        const others = [1, 2, 3].map((step) => (seat + step) % 4);
        const sizes = others.map((other) => deal.hands[other]!.length);
        for (const other of others) {
          // The real hand holds nothing that was ruled out.
          expect(maskOf(deal.hands[other]!) & excluded[other]!).toBe(0);
          if ((excluded[other]! & unseen) !== 0) seen.voids++;
        }
        sampler.prepare(
          unseen,
          sizes,
          others.map((other) => excluded[other]!),
        );
        for (let n = 0; n < 20; n++) {
          sampler.draw(prng, out);
          expect(out[0]! | out[1]! | out[2]!).toBe(unseen);
          others.forEach((other, i) => {
            expect(popCount(out[i]!)).toBe(sizes[i]);
            expect(out[i]! & excluded[other]!).toBe(0);
          });
        }
        seen.positions++;
      }
      state = mustApply(state, randomMove(state, random));
    }
  }
  return seen;
}

describe('dealing the unseen cards', () => {
  it('keeps hand sizes and voids in trick contracts', () => {
    for (const [i, contract] of (['plus', 'minus', 'kupe', 'dame', 'kraljKupa'] as const).entries()) {
      const seen = checkPositions(contract, i + 1, 25);
      expect(seen.positions).toBeGreaterThan(300);
      expect(seen.voids).toBeGreaterThan(100);
    }
  });

  it('keeps what Lora passes show', () => {
    expect(checkPositions('lora', 11, 150).voids).toBeGreaterThan(500);
  });

  it('rules out every card that was playable when a seat passed, and only then', () => {
    const input = {
      seat: 0 as const,
      options: NO_OPTIONS,
      contract: 'lora' as const,
      hand: cards('8C 9C 10C JC QC KC AC'),
      handSizes: [7, 8, 7, 8] as const,
      trick: [],
      tricks: [],
      loraMoves: [
        { seat: 0, card: card('7C') },
        { seat: 1, card: null },
        { seat: 2, card: card('7D') },
        { seat: 3, card: null },
      ] as const,
    };
    const { excluded } = loadPosition(new Sim(), input);
    // Seat 1 passed with only the club column open: no 8 of clubs, and no other 7.
    expect(excluded[1]).toBe(maskOf(cards('8C 7D 7H 7S')));
    expect(excluded[3]).toBe(maskOf(cards('8C 8D 7H 7S')));
    expect(excluded[2]).toBe(0);
  });

  it('records a failure to follow suit', () => {
    const { excluded } = loadPosition(
      new Sim(),
      position({ contract: 'minus', hand: '7D 8D 9D 10D JD QD KD AD', trick: [2, '7S 8H'] }),
    );
    expect(excluded[3]).toBe(maskOf(cards('7S 8S 9S 10S JS QS KS AS')));
    expect(excluded[2]).toBe(0);
  });

  it('draws every fitting deal equally often', () => {
    const unseen = maskOf(cards('7C 8C 9C 10C JC QC'));
    const excluded = [maskOf(cards('7C 8C')), maskOf(cards('9C')), maskOf(cards('10C'))];
    const masks = [...Array(64).keys()].filter((set) => (set & ~unseen) === 0 && popCount(set) === 2);
    const fitting = masks.flatMap((a) =>
      masks
        .filter((b) => (a & b) === 0)
        .map((b) => [a, b, unseen & ~(a | b)])
        .filter((hands) => hands.every((hand, i) => (hand & excluded[i]!) === 0)),
    );
    const sampler = new Sampler();
    sampler.prepare(unseen, [2, 2, 2], excluded);
    const prng = new Prng(5);
    const out = new Int32Array(3);
    const counts = new Map<string, number>(fitting.map((hands) => [hands.join(), 0]));
    const draws = 2000 * fitting.length;
    for (let n = 0; n < draws; n++) {
      sampler.draw(prng, out);
      const key = out.join();
      expect(counts.has(key)).toBe(true);
      counts.set(key, counts.get(key)! + 1);
    }
    expect(fitting.length).toBeGreaterThan(10);
    for (const count of counts.values()) expect(Math.abs(count - 2000)).toBeLessThan(200);
  });

  it('solves tight constraints at once', () => {
    // Each seat can hold exactly one suit, so only one deal fits.
    const suit = (s: number) => (0xff << (8 * s)) | 0;
    const unseen = suit(0) | suit(1) | suit(2);
    const sampler = new Sampler();
    sampler.prepare(unseen, [8, 8, 8], [~suit(0), ~suit(1), ~suit(2)]);
    const out = new Int32Array(3);
    sampler.draw(new Prng(1), out);
    expect([...out]).toEqual([suit(0), suit(1), suit(2)]);
  });

  it('refuses constraints that no deal fits', () => {
    const sampler = new Sampler();
    expect(() => sampler.prepare(0b111, [1, 1, 1], [0b001, 0b001, 0b001])).toThrow(RangeError);
    expect(() => sampler.prepare(0b111, [1, 1, 0], [0, 0, 0])).toThrow(RangeError);
  });
});
