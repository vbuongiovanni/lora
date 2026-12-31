// One full game between four players, on packages/rules.
import {
  apply,
  createGame,
  legalMoves,
  SEATS,
  shuffledDeck,
  viewFor,
  type Action,
  type GameState,
  type Options,
  type Seat,
} from '@lora/rules';
import { seededRandom } from '../src/index.ts';
import type { Player } from './players.ts';

/** Called around every choice a player makes, so it can be timed. */
export type Around = <T>(seat: Seat, kind: 'card' | 'contract', view: GameState, choose: () => T) => T;

export interface GameSetup {
  readonly players: readonly [Player, Player, Player, Player];
  readonly firstDealer: Seat;
  readonly seed: number;
  readonly options?: Partial<Options>;
  readonly around?: Around;
}

export function playGame(setup: GameSetup): GameState {
  const { players, seed } = setup;
  // Deals have their own stream, so games with the same seed get the same cards whoever plays.
  const deals = seededRandom(Math.imul(seed, 31) + 1);
  const randoms = SEATS.map((seat) => seededRandom(Math.imul(seed, 31) + 2 + seat));
  const around: Around = setup.around ?? ((_seat, _kind, _state, choose) => choose());
  let state = createGame({ firstDealer: setup.firstDealer, options: setup.options ?? {} });

  while (state.phase !== 'gameOver') {
    let action: Action;
    const { deal } = state;
    if (state.phase === 'awaitingDeal') {
      action = { type: 'deal', deck: shuffledDeck(deals) };
    } else if (state.phase === 'choosingContract') {
      const seat = deal!.chooser;
      const contract = around(seat, 'contract', state, () =>
        players[seat].contract(viewFor(state, seat), randoms[seat]!),
      );
      action = { type: 'chooseContract', seat, contract };
    } else {
      const seat = deal!.turn;
      const moves = legalMoves(viewFor(state, seat));
      if (moves.yourTurn && moves.mustPass) {
        action = { type: 'pass', seat };
      } else {
        const card = around(seat, 'card', state, () => players[seat].card(viewFor(state, seat), randoms[seat]!));
        action = { type: 'playCard', seat, card };
      }
    }
    const result = apply(state, action);
    if (!result.ok) throw new Error(`${JSON.stringify(action)} was refused: ${result.error.code}`);
    state = result.state;
  }
  return state;
}
