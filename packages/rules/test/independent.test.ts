// A second, deliberately naive version of the rules, written from the requirements document.
// It shares no legality, trick or scoring code with src, so a shared mistake cannot hide.
import { expect, it } from 'vitest';
import { apply, createGame, viewFor, type Action, type Contract, type GameState, type Options, type Seat } from '../src/index.ts';
import { seededRandom } from './helpers.ts';

const ORDER = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const CONTRACT_NAMES: Contract[] = ['plus', 'minus', 'kupe', 'dame', 'kraljKupa', 'lora'];
const SEAT_LIST: Seat[] = [0, 1, 2, 3];
const rank = (card: number) => ORDER[card % 8]!;
const suit = (card: number) => ['clubs', 'diamonds', 'hearts', 'spades'][Math.floor(card / 8)]!;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function playGame(seed: number, options: Options) {
  const random = seededRandom(seed);
  let dealer = random(4);
  let state: GameState = deepFreeze(createGame({ firstDealer: dealer as Seat, options }));
  const totals = [0, 0, 0, 0];
  const left = SEAT_LIST.map(() => new Set(CONTRACT_NAMES));
  let refusals = 0;

  const accepted = (action: Action) => {
    const result = apply(state, action);
    if (!result.ok) throw new Error(`seed ${seed}: refused ${JSON.stringify(action)}`);
    state = deepFreeze(result.state);
  };
  // A plain comparison: expect() is too slow for the millions of moves checked here.
  const check = (action: Action, allowed: boolean) => {
    const { ok } = apply(state, action);
    if (!ok) refusals++;
    if (ok !== allowed) throw new Error(`seed ${seed}: ${JSON.stringify(action)} should be ${allowed ? 'allowed' : 'refused'}`);
  };

  for (let deal = 1; deal <= 24; deal++) {
    const deck: number[] = [];
    while (deck.length < 32) {
      const next = random(32);
      if (!deck.includes(next)) deck.push(next);
    }
    accepted({ type: 'deal', deck });
    const chooser = (dealer + 1) % 4;
    // Take the hands from the state, checking that they are the whole deck split evenly.
    const hands = SEAT_LIST.map((seat) => [...viewFor(state, seat).deal!.hand]);
    expect(hands.map((hand) => hand.length)).toEqual([8, 8, 8, 8]);
    expect(new Set(hands.flat()).size).toBe(32);

    let contract: Contract;
    if (left[chooser]!.size === 1) {
      contract = [...left[chooser]!][0]!;
      expect(state.deal!.contract).toBe(contract);
    } else {
      for (const name of CONTRACT_NAMES) {
        check({ type: 'chooseContract', seat: chooser as Seat, contract: name }, left[chooser]!.has(name));
      }
      const choices = [...left[chooser]!];
      contract = choices[random(choices.length)]!;
      accepted({ type: 'chooseContract', seat: chooser as Seat, contract });
    }
    left[chooser]!.delete(contract);

    const scores = [0, 0, 0, 0];
    let turn = chooser;

    /** Tries every card in every hand, then makes one of the allowed moves. */
    const move = (allowed: number[], mayPass: boolean): number | null => {
      SEAT_LIST.forEach((seat) => {
        for (const card of hands[seat]!) {
          check({ type: 'playCard', seat, card }, seat === turn && allowed.includes(card));
        }
        check({ type: 'pass', seat }, seat === turn && mayPass);
      });
      if (mayPass) {
        accepted({ type: 'pass', seat: turn as Seat });
        return null;
      }
      const card = allowed[random(allowed.length)]!;
      accepted({ type: 'playCard', seat: turn as Seat, card });
      hands[turn] = hands[turn]!.filter((held) => held !== card);
      return card;
    };

    if (contract === 'lora') {
      const placed = new Set<string>();
      const passes = [0, 0, 0, 0];
      let start: string | null = null;
      while (hands.every((hand) => hand.length > 0)) {
        const allowed = hands[turn]!.filter((card) => {
          if (start === null || rank(card) === start) return true;
          const below = rank(card) === '7' ? 'A' : ORDER[ORDER.indexOf(rank(card)) - 1]!;
          return placed.has(`${below} of ${suit(card)}`);
        });
        const card = move(allowed, allowed.length === 0);
        if (card === null) passes[turn]!++;
        else {
          start ??= rank(card);
          placed.add(`${rank(card)} of ${suit(card)}`);
        }
        turn = (turn + 1) % 4;
      }
      SEAT_LIST.forEach((seat) => {
        const remaining = hands[seat]!.length;
        if (remaining > 0) scores[seat] = passes[seat]! + remaining;
        else scores[seat] = passes[seat] === 0 ? -8 : 0;
      });
    } else {
      const taken: string[][] = [[], [], [], []];
      const tricksWon = [0, 0, 0, 0];
      let kingWinner = -1;
      let kingInLast = false;
      let lastWinner = -1;
      for (let number = 1; number <= 8; number++) {
        const table: { seat: number; card: number }[] = [];
        for (let i = 0; i < 4; i++) {
          const led = table[0];
          const same = led ? hands[turn]!.filter((card) => suit(card) === suit(led.card)) : [];
          const card = move(same.length > 0 ? same : hands[turn]!, false)!;
          table.push({ seat: turn, card });
          turn = (turn + 1) % 4;
        }
        const inSuit = table.filter((play) => suit(play.card) === suit(table[0]!.card));
        inSuit.sort((a, b) => ORDER.indexOf(rank(b.card)) - ORDER.indexOf(rank(a.card)));
        turn = lastWinner = inSuit[0]!.seat;
        tricksWon[turn]!++;
        for (const { card } of table) {
          const name = `${rank(card)} of ${suit(card)}`;
          taken[turn]!.push(name);
          if (name === 'K of hearts') {
            kingWinner = turn;
            kingInLast = number === 8;
          }
        }
        const all = taken.flat();
        if (contract === 'kupe' && all.filter((name) => name.endsWith('hearts')).length === 8) break;
        if (contract === 'dame' && all.filter((name) => name.startsWith('Q')).length === 4) break;
      }
      SEAT_LIST.forEach((seat) => {
        const none = tricksWon[seat] === 0;
        const hearts = taken[seat]!.filter((name) => name.endsWith('hearts')).length;
        if (contract === 'plus') scores[seat] = none ? (options.plusPenalty ? 8 : 0) : 0 - tricksWon[seat]!;
        if (contract === 'minus') scores[seat] = none ? (options.minusBonus ? -8 : 0) : tricksWon[seat]!;
        if (contract === 'kupe') scores[seat] = hearts === 8 ? -8 : hearts;
        if (contract === 'dame') scores[seat] = 2 * taken[seat]!.filter((name) => name.startsWith('Q')).length;
        if (contract === 'kraljKupa') {
          if (seat === kingWinner) scores[seat]! += 4;
          if (seat === lastWinner) scores[seat]! += 4;
          if (seat === kingWinner && kingInLast && options.kingLastTrick) scores[seat] = 16;
        }
      });
    }

    SEAT_LIST.forEach((seat) => {
      totals[seat]! += scores[seat]!;
      if (options.ruleOf50 && totals[seat] === 50) totals[seat] = 0;
    });
    expect(state.history).toHaveLength(deal);
    expect(state.history.at(-1)).toMatchObject({ dealNumber: deal, dealer, chooser, contract, scores, totals });
    expect(state.phase).toBe(deal === 24 ? 'gameOver' : 'awaitingDeal');
    dealer = (dealer + 1) % 4;
  }
  expect(left.every((set) => set.size === 0)).toBe(true);
  return { refusals, resets: state.history.flatMap((summary) => summary.reset).length, history: state.history };
}

const all = (on: boolean): Options => ({ plusPenalty: on, minusBonus: on, kingLastTrick: on, ruleOf50: on });

it.each([
  ['off', false],
  ['on', true],
])('agrees with an independent version of the rules, all options %s', (_name, on) => {
  const games = Array.from({ length: 150 }, (_, i) => playGame(9000 + i, all(on)));
  // Show that the interesting cases were reached.
  const scores = games.flatMap((game) => game.history);
  const seen = (contract: Contract, score: number) =>
    scores.some((summary) => summary.contract === contract && summary.scores.includes(score));
  expect(games.every((game) => game.refusals > 1000)).toBe(true);
  expect(seen('lora', -8)).toBe(true);
  expect(seen('lora', 0)).toBe(true);
  expect(seen('kraljKupa', 16)).toBe(on);
  expect(seen('plus', 8)).toBe(on);
  expect(seen('minus', -8)).toBe(on);
  expect(games.some((game) => game.resets > 0)).toBe(on);
});
