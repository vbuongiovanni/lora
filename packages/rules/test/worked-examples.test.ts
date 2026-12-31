// TR70: every row of both worked-example tables, the trick example and the Lora contract example.
import { describe, expect, it } from 'vitest';
import {
  addDealScores,
  DEFAULT_OPTIONS,
  legalMoves,
  scoreDame,
  scoreKraljKupa,
  scoreKupe,
  scoreLora,
  scoreMinus,
  scorePlus,
  viewFor,
} from '../src/index.ts';
import { card, cards, mustApply, playCards, startContract } from './helpers.ts';

const off = DEFAULT_OPTIONS;

describe('worked examples, all options off', () => {
  it('Plus: tricks taken 3, 0, 4, 1', () => {
    expect(scorePlus([3, 0, 4, 1], off)).toEqual([-3, 0, -4, -1]);
  });
  it('Minus: tricks taken 3, 0, 4, 1', () => {
    expect(scoreMinus([3, 0, 4, 1], off)).toEqual([3, 0, 4, 1]);
  });
  it('Kupe: C takes all eight', () => {
    expect(scoreKupe([0, 0, 8, 0])).toEqual([0, 0, -8, 0]);
  });
  it('Dame: B takes three, D takes one', () => {
    expect(scoreDame([0, 3, 0, 1])).toEqual([0, 6, 0, 2]);
  });
  it('A takes the K of hearts in trick 3, B wins the last trick', () => {
    expect(scoreKraljKupa({ kingTakenBy: 0, lastTrickWonBy: 1, kingInLastTrick: false }, off)).toEqual([4, 4, 0, 0]);
  });
  it('D takes the K of hearts in the last trick', () => {
    expect(scoreKraljKupa({ kingTakenBy: 3, lastTrickWonBy: 3, kingInLastTrick: true }, off)).toEqual([0, 0, 0, 8]);
  });
  it('Lora: A goes out without passing', () => {
    expect(scoreLora([0, 2, 4, 1], [0, 3, 0, 2])).toEqual([-8, 5, 4, 3]);
  });
  it('Lora: same, but A passed once', () => {
    expect(scoreLora([0, 2, 4, 1], [1, 3, 0, 2])).toEqual([0, 5, 4, 3]);
  });
  it('totals 44, 47, 10, -3 plus +6, +5, 0, -3', () => {
    expect(addDealScores([44, 47, 10, -3], [6, 5, 0, -3], off)).toEqual({ totals: [50, 52, 10, -6], reset: [] });
  });
});

describe('worked examples with an option on', () => {
  it('O1: Plus', () => {
    expect(scorePlus([3, 0, 4, 1], { plusPenalty: true })).toEqual([-3, 8, -4, -1]);
  });
  it('O2: Minus', () => {
    expect(scoreMinus([3, 0, 4, 1], { minusBonus: true })).toEqual([3, -8, 4, 1]);
  });
  it('O3: D takes the K of hearts in the last trick', () => {
    const result = { kingTakenBy: 3, lastTrickWonBy: 3, kingInLastTrick: true } as const;
    expect(scoreKraljKupa(result, { kingLastTrick: true })).toEqual([0, 0, 0, 16]);
  });
  it('O4: totals', () => {
    expect(addDealScores([44, 47, 10, -3], [6, 5, 0, -3], { ruleOf50: true })).toEqual({
      totals: [0, 52, 10, -6],
      reset: [0],
    });
  });
});

it('trick example: B wins with the K of hearts and leads next', () => {
  // A=0 leads 10H, B=1 plays KH, C=2 has no hearts and plays AS, D=3 plays 7H.
  let state = startContract('plus', { 0: '10H', 1: 'KH', 2: 'AS 7S 8S 9S 10S JS QS KS', 3: '7H' });
  state = playCards(state, '10H KH AS 7H');
  expect(state.deal!.tricks).toHaveLength(1);
  expect(state.deal!.tricks[0]!.winner).toBe(1);
  expect(state.deal!.turn).toBe(1);
});

describe('Lora contract example: A starts with the Q of diamonds', () => {
  it('B may play only the K of diamonds or another queen', () => {
    const state = playCards(startContract('lora', { 0: 'QD', 1: 'KD QC QH QS 7C 7D 7H 7S' }), 'QD');
    const moves = legalMoves(viewFor(state, 1));
    expect(moves.yourTurn && [...moves.legal].sort((a, b) => a - b)).toEqual(
      cards('QC KD QH QS').sort((a, b) => a - b),
    );
    expect(moves.yourTurn && moves.illegal).toEqual(
      expect.arrayContaining([
        { card: card('7C'), reason: 'columnNeedsStartRank' },
        { card: card('7D'), reason: 'notNextInColumn' },
      ]),
    );
  });

  it('B with none of them passes and gains one point', () => {
    let state = playCards(startContract('lora', { 0: 'QD', 1: '7C 7D 7H 7S 8C 8D 8H 8S' }), 'QD');
    const moves = legalMoves(viewFor(state, 1));
    expect(moves.yourTurn && moves.mustPass).toBe(true);
    const passed = mustApply(state, { type: 'pass', seat: 1 });
    state = passed.state;
    expect(passed.events).toEqual([{ type: 'passed', seat: 1 }]);
    expect(viewFor(state, 0).deal!.points).toEqual([0, 1, 0, 0]);
    expect(state.deal!.turn).toBe(2);
  });
});
