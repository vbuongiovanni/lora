// X1-X8 and the contract flow rules that need real play (C4, T7, T8, L8, E1).
import { describe, expect, it } from 'vitest';
import {
  apply,
  createGame,
  RulesInvariantError,
  scoreKraljKupa,
  scoreKupe,
  scoreMinus,
  scorePlus,
  SUIT,
  suitOf,
  type GameState,
  type Options,
} from '../src/index.ts';
import {
  card,
  deckFor,
  finishCurrentDeal,
  lastSummary,
  mustApply,
  playCards,
  refused,
  startContract,
  wholeSuit,
} from './helpers.ts';

/** Seat 0 holds every club and leads, so nobody can follow and it takes all eight tricks. */
function sweep(contract: 'plus' | 'minus', options: Partial<Options>) {
  return lastSummary(finishCurrentDeal(startContract(contract, { 0: wholeSuit('C') }, options)));
}

describe('X1: one player takes all eight tricks in Plus', () => {
  it('scores -8 and 0', () => {
    expect(sweep('plus', {}).scores).toEqual([-8, 0, 0, 0]);
    expect(scorePlus([8, 0, 0, 0], { plusPenalty: false })).toEqual([-8, 0, 0, 0]);
  });
  it('gives the others +8 with O1', () => {
    expect(sweep('plus', { plusPenalty: true }).scores).toEqual([-8, 8, 8, 8]);
  });
});

describe('X2: one player takes all eight tricks in Minus', () => {
  it('scores +8 and 0', () => {
    expect(sweep('minus', {}).scores).toEqual([8, 0, 0, 0]);
    expect(scoreMinus([0, 0, 8, 0], { minusBonus: false })).toEqual([0, 0, 8, 0]);
  });
  it('gives the others -8 with O2', () => {
    expect(sweep('minus', { minusBonus: true }).scores).toEqual([8, -8, -8, -8]);
  });
});

describe('X3: with O3 on, K of hearts early plus the last trick is 8', () => {
  it('in the scoring function', () => {
    const result = { kingTakenBy: 1, lastTrickWonBy: 1, kingInLastTrick: false } as const;
    expect(scoreKraljKupa(result, { kingLastTrick: true })).toEqual([0, 8, 0, 0]);
  });
  it('in real play', () => {
    let state = startContract(
      'kraljKupa',
      { 0: 'AH AC KC QC JC 10C 9C 8C', 1: 'KH' },
      { kingLastTrick: true },
    );
    state = finishCurrentDeal(playCards(state, 'AH KH'));
    expect(lastSummary(state).scores).toEqual([8, 0, 0, 0]);
  });
  it('but 16 when the king is in the last trick', () => {
    let state = startContract('kraljKupa', { 0: wholeSuit('C'), 1: 'KH' }, { kingLastTrick: true });
    state = playCards(state, '7C'); // seat 1 throws the king away early, so it is not in the last trick
    state = finishCurrentDeal(state, (legal) => legal.find((c) => c === card('KH')) ?? legal[0]!);
    expect(lastSummary(state).scores).toEqual([8, 0, 0, 0]);

    let late = startContract('kraljKupa', { 0: wholeSuit('C'), 1: 'KH' }, { kingLastTrick: true });
    late = finishCurrentDeal(late, (legal) => legal.find((c) => c !== card('KH')) ?? legal[0]!);
    expect(lastSummary(late).scores).toEqual([16, 0, 0, 0]);
  });
});

it('X4: seven hearts and one heart score +7 and +1', () => {
  expect(scoreKupe([7, 1, 0, 0])).toEqual([7, 1, 0, 0]);
});

it('X5: a penalty card discarded on another suit counts against the trick winner', () => {
  let state = startContract('dame', { 0: 'AC', 1: 'QH 7H 8H 9H 10H JH KH AH' });
  state = finishCurrentDeal(playCards(state, 'AC QH'));
  const trick = state.deal!.tricks[0]!;
  expect(trick.plays[1]).toEqual({ seat: 1, card: card('QH') });
  expect(trick.winner).toBe(0);
  expect(lastSummary(state).scores[1]).toBe(0);
  expect(lastSummary(state).scores[0]).toBeGreaterThanOrEqual(2);
});

it('X6: a fourth pass in a row is an invariant error, not a refused move', () => {
  const state = playCards(startContract('lora', { 0: 'QD' }), 'QD');
  // Unreachable in real play, so build it: nobody holds a playable card.
  const sevens = [card('7C'), card('7D'), card('7H'), card('7S')] as const;
  let broken: GameState = {
    ...state,
    deal: { ...state.deal!, hands: [[sevens[0]], [sevens[1]], [sevens[2]], [sevens[3]]] },
  };
  for (let i = 0; i < 3; i++) broken = mustApply(broken, { type: 'pass', seat: broken.deal!.turn }).state;
  const before = JSON.stringify(broken);
  const fourth = () => apply(broken, { type: 'pass', seat: broken.deal!.turn });
  expect(fourth).toThrow(RulesInvariantError);
  expect(fourth).toThrow(expect.objectContaining({ code: 'allPassed' }));
  expect(JSON.stringify(broken)).toBe(before);
});

describe('X7: with O4 on, a total reaching 50 on the final deal', () => {
  function lastDeal(ruleOf50: boolean) {
    const fresh = createGame({ firstDealer: 0, options: { ruleOf50 } });
    // 23 deals done: dealer is seat 2, so seat 3 chooses and has only Minus left.
    const state: GameState = {
      ...fresh,
      dealer: 2,
      totals: [10, 20, 30, 42],
      contractsLeft: [[], [], [], ['minus']],
      history: Array.from({ length: 23 }, (_, i) => ({
        dealNumber: i + 1,
        dealer: 0,
        chooser: 1,
        contract: 'plus',
        scores: [0, 0, 0, 0],
        totals: [0, 0, 0, 0],
        reset: [],
      })),
    };
    const dealt = mustApply(state, { type: 'deal', deck: deckFor({ 3: wholeSuit('C') }) });
    expect(dealt.state.phase).toBe('playing');
    return finishCurrentDeal(dealt.state);
  }

  it('becomes 0 before the winner is decided', () => {
    const state = lastDeal(true);
    expect(state.phase).toBe('gameOver');
    expect(state.totals).toEqual([10, 20, 30, 0]);
    expect(lastSummary(state).reset).toEqual([3]);
  });
  it('stays 50 with O4 off', () => {
    expect(lastDeal(false).totals).toEqual([10, 20, 30, 50]);
  });
});

it('X8: an illegal card is refused, the game does not change, and the reason is given', () => {
  const state = playCards(startContract('minus', { 0: '10H', 1: 'KH 7S' }), '10H');
  expect(refused(state, { type: 'playCard', seat: 1, card: card('7S') })).toEqual({
    code: 'illegalCard',
    reason: 'mustFollowSuit',
  });
});

describe('early end of a deal', () => {
  it('T8: Kupe stops after the eighth heart', () => {
    // Seat 0 draws out all the other hearts with its ace.
    let state = startContract('kupe', { 0: 'AH 7C', 1: '7H 8H 9H 10H', 2: 'JH QH', 3: 'KH' });
    state = playCards(state, 'AH 7H JH KH');
    expect(state.phase).toBe('playing');
    state = finishCurrentDeal(state);
    expect(state.phase).toBe('awaitingDeal');
    const hearts = state.deal!.tricks.flatMap((t) => t.plays).filter((p) => suitOf(p.card) === SUIT.hearts);
    expect(hearts).toHaveLength(8);
    const lastTrick = state.deal!.tricks.at(-1)!;
    expect(lastTrick.plays.some((p) => suitOf(p.card) === SUIT.hearts)).toBe(true);
  });

  it('T8: Kupe ends after two tricks when they hold all eight hearts', () => {
    let state = startContract('kupe', { 0: 'AH KH', 1: '7H 8H', 2: '9H 10H', 3: 'JH QH' });
    state = playCards(state, 'AH 7H 9H JH KH 8H 10H QH');
    expect(state.phase).toBe('awaitingDeal');
    expect(state.deal!.tricks).toHaveLength(2);
    expect(lastSummary(state).scores).toEqual([-8, 0, 0, 0]);
  });

  it('T8: Dame stops after the trick with the fourth queen', () => {
    // The filler gives seats 1, 2 and 3 no other clubs, so three queens fall on the first trick.
    let state = startContract('dame', { 0: 'AC QS', 1: 'QC', 2: 'QD', 3: 'QH' });
    state = playCards(state, 'AC QC QD QH');
    expect(state.phase).toBe('playing');
    state = playCards(state, 'QS 7D 7H 7S');
    expect(state.phase).toBe('awaitingDeal');
    expect(state.deal!.tricks).toHaveLength(2);
    expect(lastSummary(state).scores).toEqual([8, 0, 0, 0]);
  });

  it('T7: Kralj kupa runs all eight tricks after the king is taken', () => {
    let state = startContract('kraljKupa', { 0: 'AH', 1: 'KH' });
    state = playCards(state, 'AH KH');
    expect(state.phase).toBe('playing');
    expect(finishCurrentDeal(state).deal!.tricks).toHaveLength(8);
  });

  it.each(['plus', 'minus'] as const)('T7: %s runs all eight tricks', (contract) => {
    expect(finishCurrentDeal(startContract(contract, {})).deal!.tricks).toHaveLength(8);
  });

  it('L3: a column continues from the ace to the 7', () => {
    const state = startContract('lora', { 0: 'AC', 1: '7C 8C' });
    const open = playCards(state, 'AC');
    expect(refused(open, { type: 'playCard', seat: 1, card: card('8C') })).toEqual({
      code: 'illegalCard',
      reason: 'notNextInColumn',
    });
    expect(playCards(open, '7C').deal!.columns).toEqual([2, 0, 0, 0]);
  });

  it('L8: Lora ends as soon as one hand is empty', () => {
    const state = finishCurrentDeal(startContract('lora', { 0: wholeSuit('C') }));
    expect(state.phase).toBe('awaitingDeal');
    expect(state.deal!.hands.filter((hand) => hand.length === 0)).toHaveLength(1);
  });
});

it('C4: the last contract is assigned automatically', () => {
  const fresh = createGame({ firstDealer: 3 });
  const state: GameState = { ...fresh, contractsLeft: [['dame'], fresh.contractsLeft[1], [], []] };
  const dealt = mustApply(state, { type: 'deal', deck: deckFor({}) });
  expect(dealt.state.phase).toBe('playing');
  expect(dealt.state.deal!.contract).toBe('dame');
  expect(dealt.state.deal!.turn).toBe(0); // C5
  expect(dealt.state.contractsLeft[0]).toEqual([]);
  expect(dealt.events).toEqual([
    { type: 'dealStarted', dealNumber: 1, dealer: 3, chooser: 0 },
    { type: 'contractChosen', seat: 0, contract: 'dame', automatic: true },
  ]);
});
