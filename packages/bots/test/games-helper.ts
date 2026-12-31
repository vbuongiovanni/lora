// Whole games between computer players. packages/rules refuses any illegal choice.
import { apply, createGame, legalMoves, shuffledDeck, viewFor, type Action, type Seat } from '@lora/rules';
import { expect, it } from 'vitest';
import { chooseCard, chooseContract, contractInput, playInput, seededRandom } from '../src/index.ts';
import { ALL_OPTIONS } from './helpers.ts';

export function legalGames(first: number, count: number): void {
  it.each(ALL_OPTIONS.slice(first, first + count).map((options, i) => [first + i, options] as const))(
    'only legal choices over whole games with option mix %i',
    (mix, options) => {
      const random = seededRandom(500 + mix);
      for (let game = 0; game < 4; game++) {
        const config = { samples: 1 + random(8), contractSamples: 1 + random(4) };
        let state = createGame({ firstDealer: random(4) as Seat, options });
        while (state.phase !== 'gameOver') {
          let action: Action;
          if (state.phase === 'awaitingDeal') {
            action = { type: 'deal', deck: shuffledDeck(random) };
          } else if (state.phase === 'choosingContract') {
            const seat = state.deal!.chooser;
            action = {
              type: 'chooseContract',
              seat,
              contract: chooseContract(contractInput(viewFor(state, seat)), random, config),
            };
          } else {
            const seat = state.deal!.turn;
            const view = viewFor(state, seat);
            const moves = legalMoves(view);
            action =
              moves.yourTurn && moves.mustPass
                ? { type: 'pass', seat }
                : { type: 'playCard', seat, card: chooseCard(playInput(view), random, config) };
          }
          const result = apply(state, action);
          if (!result.ok) throw new Error(`${JSON.stringify(action)} was refused: ${result.error.code}`);
          state = result.state;
        }
        expect(state.history).toHaveLength(24);
      }
    },
  );
}
