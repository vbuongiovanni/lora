// Every error code, and what each leaves behind (nothing).
import { describe, expect, it } from 'vitest';
import { createGame, newDeck, shuffle, shuffledDeck, isValidDeck, type Card, type Seat } from '../src/index.ts';
import { card, deckFor, finishCurrentDeal, mustApply, playCards, refused, seededRandom, startContract } from './helpers.ts';

const fresh = createGame({ firstDealer: 3 });
const choosing = mustApply(fresh, { type: 'deal', deck: deckFor({ 0: '10H', 1: 'KH 7S' }) }).state;
const playing = mustApply(choosing, { type: 'chooseContract', seat: 0, contract: 'plus' }).state;

describe('invalidDeck', () => {
  const deck = newDeck();
  it.each([
    ['too short', deck.slice(1)],
    ['too long', [...deck, 0]],
    ['a duplicate', [0, ...deck.slice(1, 31), 0]],
    ['out of range', [32, ...deck.slice(1)]],
    ['negative', [-1, ...deck.slice(1)]],
    ['not an integer', [0.5, ...deck.slice(1)]],
    ['strings', deck.map(String)],
    ['not an array', 'deck'],
  ])('%s', (_name, bad) => {
    expect(refused(fresh, { type: 'deal', deck: bad as Card[] })).toEqual({ code: 'invalidDeck' });
  });
});

it('unknownAction', () => {
  for (const bad of [{ type: 'cheat' }, {}, null, undefined]) {
    expect(refused(playing, bad as never)).toEqual({ code: 'unknownAction' });
  }
});

it('wrongPhase', () => {
  const wrong = { code: 'wrongPhase' };
  expect(refused(fresh, { type: 'chooseContract', seat: 0, contract: 'plus' })).toEqual(wrong);
  expect(refused(fresh, { type: 'playCard', seat: 0, card: 0 })).toEqual(wrong);
  expect(refused(fresh, { type: 'pass', seat: 0 })).toEqual(wrong);
  expect(refused(choosing, { type: 'deal', deck: newDeck() })).toEqual(wrong);
  expect(refused(choosing, { type: 'playCard', seat: 0, card: card('10H') })).toEqual(wrong);
  expect(refused(choosing, { type: 'pass', seat: 0 })).toEqual(wrong);
  expect(refused(playing, { type: 'deal', deck: newDeck() })).toEqual(wrong);
  expect(refused(playing, { type: 'chooseContract', seat: 0, contract: 'minus' })).toEqual(wrong);
});

it('notYourTurn', () => {
  const wrong = { code: 'notYourTurn' };
  expect(refused(choosing, { type: 'chooseContract', seat: 1, contract: 'plus' })).toEqual(wrong);
  expect(refused(playing, { type: 'playCard', seat: 1, card: card('KH') })).toEqual(wrong);
  expect(refused(playing, { type: 'pass', seat: 2 })).toEqual(wrong);
  expect(refused(playing, { type: 'playCard', seat: 7 as Seat, card: card('KH') })).toEqual(wrong);
});

it('contractUnavailable: already used, or not a contract', () => {
  // Play until seat 0 chooses again.
  let state = finishCurrentDeal(playing);
  for (let i = 0; i < 3; i++) {
    state = mustApply(state, { type: 'deal', deck: deckFor({}) }).state;
    state = mustApply(state, { type: 'chooseContract', seat: state.deal!.chooser, contract: 'minus' }).state;
    state = finishCurrentDeal(state);
  }
  state = mustApply(state, { type: 'deal', deck: deckFor({}) }).state;
  const wrong = { code: 'contractUnavailable' };
  expect(refused(state, { type: 'chooseContract', seat: 0, contract: 'plus' })).toEqual(wrong);
  expect(refused(state, { type: 'chooseContract', seat: 0, contract: 'jack' as 'plus' })).toEqual(wrong);
});

it('cardNotInHand', () => {
  const wrong = { code: 'cardNotInHand' };
  expect(refused(playing, { type: 'playCard', seat: 0, card: card('KH') })).toEqual(wrong);
  expect(refused(playing, { type: 'playCard', seat: 0, card: 99 })).toEqual(wrong);
});

it('illegalCard carries a reason', () => {
  const trick = playCards(playing, '10H');
  expect(refused(trick, { type: 'playCard', seat: 1, card: card('7S') })).toEqual({
    code: 'illegalCard',
    reason: 'mustFollowSuit',
  });
  const lora = playCards(startContract('lora', { 0: 'QD', 1: '7C 7D KD' }), 'QD');
  expect(refused(lora, { type: 'playCard', seat: 1, card: card('7C') })).toEqual({
    code: 'illegalCard',
    reason: 'columnNeedsStartRank',
  });
  expect(refused(lora, { type: 'playCard', seat: 1, card: card('7D') })).toEqual({
    code: 'illegalCard',
    reason: 'notNextInColumn',
  });
});

it('passNotAllowed: in a trick contract, or holding a playable card', () => {
  const wrong = { code: 'passNotAllowed' };
  expect(refused(playing, { type: 'pass', seat: 0 })).toEqual(wrong);
  const lora = startContract('lora', { 0: 'QD', 1: 'KD' });
  expect(refused(lora, { type: 'pass', seat: 0 })).toEqual(wrong); // L1: the first player must play
  expect(refused(playCards(lora, 'QD'), { type: 'pass', seat: 1 })).toEqual(wrong);
});

it('createGame refuses a seat that does not exist', () => {
  expect(() => createGame({ firstDealer: 4 as Seat })).toThrow(RangeError);
});

describe('shuffle', () => {
  it('returns a permutation and leaves its input alone', () => {
    const deck = Object.freeze(newDeck());
    const shuffled = shuffle(deck, seededRandom(1));
    expect(shuffled).not.toEqual(deck);
    expect(isValidDeck(shuffled)).toBe(true);
    expect(isValidDeck(shuffledDeck(seededRandom(2)))).toBe(true);
  });
  it('asks for one number per position, each bounded by that position (Fisher-Yates)', () => {
    const asked: number[] = [];
    expect(shuffle([1, 2, 3, 4], (max) => (asked.push(max), 0))).toEqual([2, 3, 4, 1]);
    expect(asked).toEqual([4, 3, 2]);
  });
  it('rejects a random source that goes out of range', () => {
    expect(() => shuffle([1, 2], () => 2)).toThrow(RangeError);
    expect(() => shuffle([1, 2], () => 0.5)).toThrow(RangeError);
  });
});
