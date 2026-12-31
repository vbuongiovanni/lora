import { legalMoves, newDeck, viewFor, type Card, type GameState } from '@lora/rules';
import { describe, expect, it } from 'vitest';
import { maskOf } from '../src/bits.ts';
import { Sim } from '../src/engine.ts';
import { chooseCard, chooseContract, contractInput, playInput, seededRandom } from '../src/index.ts';
import { loadPosition } from '../src/knowledge.ts';
import { policyCard } from '../src/policy.ts';
import { Prng } from '../src/random.ts';
import { Sampler } from '../src/sampler.ts';
import { card, cards, mustApply, NO_OPTIONS, position, randomMove, startDeal } from './helpers.ts';

/** The same game with the unseen cards dealt differently, in a way the public history allows. */
function redeal(state: GameState, seat: number, seed: number): GameState {
  const { unseen, excluded } = loadPosition(new Sim(), playInput(viewFor(state, seat as 0)));
  const others = [1, 2, 3].map((step) => (seat + step) % 4);
  const sampler = new Sampler();
  sampler.prepare(
    unseen,
    others.map((other) => state.deal!.hands[other]!.length),
    others.map((other) => excluded[other]!),
  );
  const out = new Int32Array(3);
  sampler.draw(new Prng(seed), out);
  const hands = state.deal!.hands.map((hand, other) => {
    const i = others.indexOf(other);
    return i < 0 ? hand : newDeck().filter((c) => (out[i]! & (1 << c)) !== 0);
  });
  return { ...state, deal: { ...state.deal!, hands: hands as unknown as [Card[], Card[], Card[], Card[]] } };
}

describe('what the computer player can see', () => {
  it('chooses the same card whatever the hidden hands are', () => {
    const random = seededRandom(3);
    let checked = 0;
    let differed = 0;
    for (let game = 0; game < 120; game++) {
      let state = startDeal(random);
      for (let moves = random(20); moves > 0 && state.phase === 'playing'; moves--) {
        state = mustApply(state, randomMove(state, random));
      }
      const seat = state.deal!.turn;
      const moves = legalMoves(viewFor(state, seat));
      if (state.phase !== 'playing' || !moves.yourTurn || moves.legal.length < 2) continue;
      const other = redeal(state, seat, game);
      if (JSON.stringify(other.deal!.hands) !== JSON.stringify(state.deal!.hands)) differed++;
      expect(chooseCard(playInput(viewFor(other, seat)), seededRandom(game), { samples: 20 })).toBe(
        chooseCard(playInput(viewFor(state, seat)), seededRandom(game), { samples: 20 }),
      );
      checked++;
    }
    expect(checked).toBeGreaterThan(50);
    expect(differed).toBeGreaterThan(40);
  });

  it('keeps totals, history and hidden hands out of its input', () => {
    const state = startDeal(seededRandom(1), 'minus');
    const input = playInput(viewFor(state, state.deal!.turn));
    expect(Object.keys(input).sort()).toEqual(
      ['contract', 'hand', 'handSizes', 'loraMoves', 'options', 'seat', 'trick', 'tricks'].sort(),
    );
    expect(Object.keys(input.options).sort()).toEqual(['kingLastTrick', 'minusBonus', 'plusPenalty']);

    const choosing = startDeal(seededRandom(1));
    const undecided = { ...choosing, phase: 'choosingContract' as const, deal: { ...choosing.deal!, contract: null } };
    const choice = contractInput(viewFor(undecided, undecided.deal.chooser));
    expect(Object.keys(choice).sort()).toEqual(['available', 'hand', 'options', 'seat']);
    expect(Object.keys(choice.options).sort()).toEqual(['kingLastTrick', 'minusBonus', 'plusPenalty']);
  });

  it('plays out each seat from its own hand and public cards only', () => {
    const random = seededRandom(9);
    const first = new Sim();
    const second = new Sim();
    for (let game = 0; game < 1500; game++) {
      let state = startDeal(random);
      for (let moves = random(30); moves > 0 && state.phase === 'playing'; moves--) {
        state = mustApply(state, randomMove(state, random));
      }
      const seat = state.deal!.turn;
      const moves = legalMoves(viewFor(state, seat));
      if (state.phase !== 'playing' || !moves.yourTurn || moves.mustPass) continue;
      const other = redeal(state, seat, game);
      for (const [sim, from] of [
        [first, state],
        [second, other],
      ] as const) {
        loadPosition(sim, playInput(viewFor(from, seat)));
        from.deal!.hands.forEach((hand, s) => (sim.hands[s] = maskOf(hand)));
      }
      for (const shooter of [-1, seat, (seat + 1) % 4]) {
        const chosen = policyCard(first, first.legal(), shooter);
        expect(moves.legal).toContain(chosen);
        expect(policyCard(second, second.legal(), shooter)).toBe(chosen);
      }
    }
  });
});

describe('choices', () => {
  it('are reproducible from the seed', () => {
    const state = startDeal(seededRandom(4), 'dame');
    const input = playInput(viewFor(state, state.deal!.turn));
    const choose = () => chooseCard(input, seededRandom(77), { samples: 3 });
    expect([choose(), choose(), choose()]).toEqual([choose(), choose(), choose()]);
  });

  it('pick at random between cards that score the same (B12)', () => {
    // Holding every heart, each lead takes all eight tricks of Plus.
    const hand = '7H 8H 9H 10H JH QH KH AH';
    const input = position({ contract: 'plus', hand });
    const counts = new Map<number, number>();
    for (let seed = 0; seed < 400; seed++) {
      const chosen = chooseCard(input, seededRandom(seed), { samples: 2 });
      counts.set(chosen, (counts.get(chosen) ?? 0) + 1);
    }
    expect([...counts.keys()].sort((a, b) => a - b)).toEqual(cards(hand));
    for (const count of counts.values()) expect(count).toBeGreaterThan(25);
  });

  it('pick at random between contracts that score the same (B12)', () => {
    // With every heart, Plus, Kupe and Lora each give -8 for certain.
    const input = {
      seat: 0 as const,
      options: NO_OPTIONS,
      hand: cards('7H 8H 9H 10H JH QH KH AH'),
      available: ['plus', 'minus', 'kupe', 'lora'] as const,
    };
    const chosen = new Set(
      Array.from({ length: 80 }, (_, seed) => chooseContract(input, seededRandom(seed), { contractSamples: 2 })),
    );
    expect([...chosen].sort()).toEqual(['kupe', 'lora', 'plus']);
  });

  it('do not search when one card is legal', () => {
    const input = position({ contract: 'minus', hand: '7S 7D 8D 9D 10D JD QD KD', trick: [3, '8S'] });
    const random = () => {
      throw new Error('no randomness is needed');
    };
    expect(chooseCard(input, random)).toBe(card('7S'));
  });

  it('take the only contract left without searching', () => {
    const input = { seat: 0 as const, options: NO_OPTIONS, hand: [], available: ['dame'] as const };
    expect(chooseContract(input, () => 0)).toBe('dame');
  });

  it('are refused out of turn, with nothing to play, or with bad settings', () => {
    const state = startDeal(seededRandom(2), 'minus');
    const waiting = ((state.deal!.turn + 1) % 4) as 0;
    expect(() => playInput(viewFor(state, waiting))).toThrow(RangeError);
    expect(() => contractInput(viewFor(state, waiting))).toThrow(RangeError);
    const input = playInput(viewFor(state, state.deal!.turn));
    expect(() => chooseCard(input, seededRandom(1), { samples: 0 })).toThrow(RangeError);
    const stuck = {
      ...position({ contract: 'lora', hand: '9C 10C JC QC KC AC 9D 10D' }),
      loraMoves: [{ seat: 1 as const, card: card('7S') }],
      handSizes: [8, 7, 8, 8] as const,
    };
    expect(() => chooseCard(stuck, seededRandom(1))).toThrow(/must pass/);
  });
});
