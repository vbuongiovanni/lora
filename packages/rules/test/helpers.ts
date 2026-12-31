import { expect } from 'vitest';
import {
  apply,
  createGame,
  legalMoves,
  makeCard,
  newDeck,
  nextSeat,
  SEATS,
  shuffledDeck,
  viewFor,
  type Action,
  type ApplyResult,
  type Card,
  type Contract,
  type DealSummary,
  type GameEvent,
  type GameState,
  type Options,
  type PerSeat,
  type RandomInt,
  type Rank,
  type Seat,
  type Suit,
} from '../src/index.ts';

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
  return names.split(' ').map(card);
}

export function wholeSuit(suit: 'C' | 'D' | 'H' | 'S'): string {
  return RANKS.map((rank) => rank + suit).join(' ');
}

/** A deck that gives each seat at least the named cards; the rest fill the gaps in order. */
export function deckFor(hands: Partial<Record<Seat, string>>): Card[] {
  const fixed = SEATS.map((seat) => (hands[seat] === undefined ? [] : cards(hands[seat])));
  const used = new Set(fixed.flat());
  const rest = newDeck().filter((c) => !used.has(c));
  return fixed.flatMap((hand) => [...hand, ...rest.splice(0, 8 - hand.length)]);
}

export function mustApply(state: GameState, action: Action): { state: GameState; events: readonly GameEvent[] } {
  const result = apply(state, action);
  if (!result.ok) {
    throw new Error(`${JSON.stringify(action)} was refused: ${JSON.stringify(result.error)}`);
  }
  return result;
}

export function errorOf(result: ApplyResult) {
  if (result.ok) throw new Error('expected the action to be refused');
  return result.error;
}

/** Asserts the action is refused and the state is left exactly as it was. */
export function refused(state: GameState, action: Action) {
  const before = JSON.stringify(state);
  const error = errorOf(apply(state, action));
  expect(JSON.stringify(state)).toBe(before);
  return error;
}

/** Deals and chooses: by default the dealer is seat 3, so seat 0 chooses and leads. */
export function startContract(
  contract: Contract,
  hands: Partial<Record<Seat, string>>,
  options: Partial<Options> = {},
): GameState {
  let state = createGame({ firstDealer: 3, options });
  state = mustApply(state, { type: 'deal', deck: deckFor(hands) }).state;
  return mustApply(state, { type: 'chooseContract', seat: 0, contract }).state;
}

/** Plays the named cards in turn order. */
export function playCards(state: GameState, names: string): GameState {
  for (const c of cards(names)) {
    state = mustApply(state, { type: 'playCard', seat: state.deal!.turn, card: c }).state;
  }
  return state;
}

/** A pass if one is due, otherwise the card picked from the legal ones. */
export function nextMove(state: GameState, pick: (legal: readonly Card[]) => Card): Action {
  const seat = state.deal!.turn;
  const moves = legalMoves(viewFor(state, seat));
  if (!moves.yourTurn) throw new Error('the seat to play has no moves');
  return moves.mustPass ? { type: 'pass', seat } : { type: 'playCard', seat, card: pick(moves.legal) };
}

export function finishCurrentDeal(state: GameState, pick = (legal: readonly Card[]) => legal[0]!): GameState {
  while (state.phase === 'playing') state = mustApply(state, nextMove(state, pick)).state;
  return state;
}

export function lastSummary(state: GameState): DealSummary {
  return state.history[state.history.length - 1]!;
}

/** Small seeded generator (mulberry32), so failures can be replayed. */
export function seededRandom(seed: number): RandomInt {
  let a = seed >>> 0;
  return (maxExclusive) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * maxExclusive);
  };
}

export function randomAction(state: GameState, random: RandomInt): Action {
  switch (state.phase) {
    case 'awaitingDeal':
      return { type: 'deal', deck: shuffledDeck(random) };
    case 'choosingContract': {
      const seat = state.deal!.chooser;
      const left = state.contractsLeft[seat];
      return { type: 'chooseContract', seat, contract: left[random(left.length)]! };
    }
    case 'playing':
      return nextMove(state, (legal) => legal[random(legal.length)]!);
    case 'gameOver':
      throw new Error('the game is over');
  }
}

export function randomOptions(random: RandomInt): Options {
  return {
    plusPenalty: random(2) === 1,
    minusBonus: random(2) === 1,
    kingLastTrick: random(2) === 1,
    ruleOf50: random(2) === 1,
  };
}

export function seatsFrom(first: Seat): PerSeat<Seat> {
  const second = nextSeat(first);
  const third = nextSeat(second);
  return [first, second, third, nextSeat(third)];
}
