// The fast playout engine must agree with packages/rules on every legal move, winner and score.
import { CONTRACTS, legalMoves, viewFor, type GameState } from '@lora/rules';
import { describe, expect, it } from 'vitest';
import { maskOf } from '../src/bits.ts';
import { contractIndex, Sim } from '../src/engine.ts';
import { playInput, seededRandom } from '../src/index.ts';
import { loadPosition } from '../src/knowledge.ts';
import { ALL_OPTIONS, mustApply, randomMove, startDeal } from './helpers.ts';

function fail(message: string): never {
  throw new Error(message);
}

function compare(sim: Sim, state: GameState, where: string): void {
  const deal = state.deal!;
  const moves = legalMoves(viewFor(state, deal.turn));
  if (!moves.yourTurn) fail(`${where}: nobody to move`);
  if (sim.over) fail(`${where}: the engine ended the deal early`);
  if (sim.turn !== deal.turn) fail(`${where}: turn ${sim.turn}, rules say ${deal.turn}`);
  if (sim.legal() !== maskOf(moves.legal)) fail(`${where}: legal ${sim.legal()}, rules say ${maskOf(moves.legal)}`);
}

describe('playout engine against packages/rules', () => {
  for (const contract of CONTRACTS) {
    it(`${contract}: same legality, winners and scores on random deals, with every option mix`, () => {
      const random = seededRandom(1000 + contractIndex(contract));
      const sim = new Sim();
      for (let game = 0; game < 400; game++) {
        const options = ALL_OPTIONS[game % 16]!;
        let state = startDeal(random, contract, options);
        const deal = state.deal!;
        sim.reset(contractIndex(contract), options, deal.turn);
        deal.hands.forEach((hand, seat) => (sim.hands[seat] = maskOf(hand)));
        while (state.phase === 'playing') {
          compare(sim, state, `${contract} game ${game}`);
          const action = randomMove(state, random);
          if (action.type === 'playCard') sim.play(action.card);
          else sim.pass();
          state = mustApply(state, action);
          const after = state.deal!;
          if (contract !== 'lora' && after.trick.length === 0) {
            // The winner of the trick leads and took it.
            expect(sim.turn).toBe(after.tricks.at(-1)!.winner);
            expect(sim.lastWinner).toBe(after.tricks.at(-1)!.winner);
          }
        }
        expect(sim.over).toBe(true);
        expect([0, 1, 2, 3].map((seat) => sim.score(seat))).toEqual(state.history[0]!.scores);
      }
    });
  }

  it('rebuilds a position from a seat view', () => {
    const random = seededRandom(7);
    const sim = new Sim();
    for (let game = 0; game < 600; game++) {
      let state = startDeal(random);
      for (let moves = random(30); moves > 0 && state.phase === 'playing'; moves--) {
        state = mustApply(state, randomMove(state, random));
      }
      if (state.phase !== 'playing') continue;
      const deal = state.deal!;
      if (!legalMoves(viewFor(state, deal.turn)).yourTurn) fail('nobody to move');
      const { unseen } = loadPosition(sim, playInput(viewFor(state, deal.turn)));
      const others = [0, 1, 2, 3].filter((seat) => seat !== deal.turn);
      expect(others.reduce((set, seat) => set | maskOf(deal.hands[seat]!), 0)).toBe(unseen);
      for (const seat of others) sim.hands[seat] = maskOf(deal.hands[seat]!);
      // Playing on with the true hands must still match the rules to the end.
      while (state.phase === 'playing') {
        compare(sim, state, `rebuilt game ${game}`);
        const action = randomMove(state, random);
        if (action.type === 'playCard') sim.play(action.card);
        else sim.pass();
        state = mustApply(state, action);
      }
      expect([0, 1, 2, 3].map((seat) => sim.score(seat))).toEqual(state.history[0]!.scores);
    }
  });
});
