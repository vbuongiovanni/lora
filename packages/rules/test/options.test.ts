// O1-O6: each option alone, and all together, changes only its own contract or totals.
import { describe, expect, it } from 'vitest';
import {
  addDealScores,
  createGame,
  DEFAULT_OPTIONS,
  rankSeats,
  scoreKraljKupa,
  scoreMinus,
  scorePlus,
  winningSeats,
  type Options,
} from '../src/index.ts';

const NAMES = ['plusPenalty', 'minusBonus', 'kingLastTrick', 'ruleOf50'] as const;

/** All 16 combinations (O5). */
const combinations: Options[] = Array.from({ length: 16 }, (_, bits) => ({
  plusPenalty: (bits & 1) !== 0,
  minusBonus: (bits & 2) !== 0,
  kingLastTrick: (bits & 4) !== 0,
  ruleOf50: (bits & 8) !== 0,
}));

function outcomes(options: Options) {
  return {
    plus: scorePlus([3, 0, 4, 1], options),
    minus: scoreMinus([3, 0, 4, 1], options),
    kraljKupa: scoreKraljKupa({ kingTakenBy: 3, lastTrickWonBy: 3, kingInLastTrick: true }, options),
    totals: addDealScores([44, 47, 10, -3], [6, 5, 0, -3], options).totals,
  };
}

const allOff = { plus: [-3, 0, -4, -1], minus: [3, 0, 4, 1], kraljKupa: [0, 0, 0, 8], totals: [50, 52, 10, -6] };
const allOn = { plus: [-3, 8, -4, -1], minus: [3, -8, 4, 1], kraljKupa: [0, 0, 0, 16], totals: [0, 52, 10, -6] };
const changes = { plusPenalty: 'plus', minusBonus: 'minus', kingLastTrick: 'kraljKupa', ruleOf50: 'totals' } as const;

it('O6: all options start off', () => {
  expect(createGame({ firstDealer: 0 }).options).toEqual(DEFAULT_OPTIONS);
  expect(Object.values(DEFAULT_OPTIONS)).toEqual([false, false, false, false]);
  expect(outcomes(DEFAULT_OPTIONS)).toEqual(allOff);
});

it.each(NAMES)('%s alone', (name) => {
  const key = changes[name];
  const options = createGame({ firstDealer: 0, options: { [name]: true } }).options;
  expect(outcomes(options)).toEqual({ ...allOff, [key]: allOn[key] });
});

it('all together', () => {
  expect(outcomes(combinations[15]!)).toEqual(allOn);
});

it('O5: every combination applies exactly its own changes', () => {
  for (const options of combinations) {
    const expected: Record<string, number[]> = { ...allOff };
    for (const name of NAMES) if (options[name]) expected[changes[name]] = allOn[changes[name]];
    expect(outcomes(options)).toEqual(expected);
  }
});

describe('rule of 50', () => {
  const on = { ruleOf50: true };
  it('resets only exactly 50, from above or below, for any number of seats', () => {
    expect(addDealScores([51, 49, 58, 42], [-1, 2, -8, 8], on)).toEqual({ totals: [0, 51, 0, 0], reset: [0, 2, 3] });
  });
});

describe('ranking (E2-E4)', () => {
  it('lists all four, lowest first', () => {
    expect(rankSeats([12, -3, 40, 0])).toEqual([
      { seat: 1, total: -3, place: 1 },
      { seat: 3, total: 0, place: 2 },
      { seat: 0, total: 12, place: 3 },
      { seat: 2, total: 40, place: 4 },
    ]);
    expect(winningSeats([12, -3, 40, 0])).toEqual([1]);
  });
  it('names every tied winner', () => {
    expect(winningSeats([5, 9, 5, 5])).toEqual([0, 2, 3]);
    expect(rankSeats([5, 9, 5, 5]).map((s) => s.place)).toEqual([1, 1, 1, 4]);
  });
});
