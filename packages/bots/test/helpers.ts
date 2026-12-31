import {
  apply,
  CONTRACTS,
  createGame,
  legalMoves,
  makeCard,
  SEATS,
  shuffledDeck,
  viewFor,
  type Action,
  type Card,
  type Contract,
  type GameState,
  type Options,
  type RandomInt,
  type Rank,
  type Seat,
  type Suit,
  type Trick,
} from '@lora/rules';
import type { PlayInput, ScoringOptions } from '../src/index.ts';

const RANKS = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['C', 'D', 'H', 'S'];

/** '10H' is the ten of hearts. */
export function card(name: string): Card {
  const rank = RANKS.indexOf(name.slice(0, -1));
  const suit = SUITS.indexOf(name.slice(-1));
  if (rank < 0 || suit < 0) throw new Error(`bad card name ${name}`);
  return makeCard(suit as Suit, rank as Rank);
}

export function cards(names: string): Card[] {
  return names === '' ? [] : names.split(' ').map(card);
}

export const NO_OPTIONS: ScoringOptions = { plusPenalty: false, minusBonus: false, kingLastTrick: false };

/** All 16 combinations of the four optional rules. */
export const ALL_OPTIONS: Options[] = Array.from({ length: 16 }, (_, bits) => ({
  plusPenalty: (bits & 1) !== 0,
  minusBonus: (bits & 2) !== 0,
  kingLastTrick: (bits & 4) !== 0,
  ruleOf50: (bits & 8) !== 0,
}));

export interface Position {
  readonly contract: Contract;
  readonly hand: string;
  /** Finished tricks: who led, the four cards in turn order, and who took it. */
  readonly tricks?: readonly (readonly [Seat, string, Seat])[];
  /** The trick in progress: who led and the cards so far. Seat 0 plays next. */
  readonly trick?: readonly [Seat, string];
}

/** What seat 0 sees at its turn in a trick contract, written by hand. */
export function position(spec: Position): PlayInput {
  const plays = (leader: Seat, names: string) =>
    cards(names).map((c, i) => ({ seat: ((leader + i) % 4) as Seat, card: c }));
  const tricks: Trick[] = (spec.tricks ?? []).map(([leader, names, winner]) => ({
    plays: plays(leader, names),
    winner,
  }));
  const trick = spec.trick === undefined ? [] : plays(spec.trick[0], spec.trick[1]);
  const hand = cards(spec.hand).sort((a, b) => a - b);
  const handSizes = SEATS.map((seat) => 8 - tricks.length - (trick.some((play) => play.seat === seat) ? 1 : 0));
  if (handSizes[0] !== hand.length) throw new Error(`seat 0 should hold ${handSizes[0]} cards`);
  return {
    seat: 0,
    options: NO_OPTIONS,
    contract: spec.contract,
    hand,
    handSizes: handSizes as [number, number, number, number],
    trick,
    tricks,
    loraMoves: [],
  };
}

export function mustApply(state: GameState, action: Action): GameState {
  const result = apply(state, action);
  if (!result.ok) throw new Error(`${JSON.stringify(action)} was refused: ${result.error.code}`);
  return result.state;
}

/** A game with one deal dealt and its contract chosen. */
export function startDeal(
  random: RandomInt,
  contract: Contract = CONTRACTS[random(CONTRACTS.length)]!,
  options: Partial<Options> = {},
  deck: readonly Card[] = shuffledDeck(random),
): GameState {
  let state = createGame({ firstDealer: random(4) as Seat, options });
  state = mustApply(state, { type: 'deal', deck });
  return mustApply(state, { type: 'chooseContract', seat: state.deal!.chooser, contract });
}

/** The seat to play passes if it must, and otherwise plays a random legal card. */
export function randomMove(state: GameState, random: RandomInt): Action {
  const seat = state.deal!.turn;
  const moves = legalMoves(viewFor(state, seat));
  if (!moves.yourTurn) throw new Error('no one to move');
  if (moves.mustPass) return { type: 'pass', seat };
  return { type: 'playCard', seat, card: moves.legal[random(moves.legal.length)]! };
}
