import { describe, expect, it } from 'vitest';
import { apply, createGame, loadGame, SavedGameError, type GameState } from '../src/index.ts';
import { randomAction, randomOptions, seededRandom } from './helpers.ts';
import versionOne from './saved-v1.json' with { type: 'json' };

const copy = (state: unknown) => JSON.parse(JSON.stringify(state));

function codeOf(saved: unknown): string {
  try {
    loadGame(saved);
  } catch (error) {
    if (error instanceof SavedGameError) return error.code;
    throw error;
  }
  return 'loaded';
}

/** Every state of one random game. */
function states(seed: number): GameState[] {
  const random = seededRandom(seed);
  const all = [createGame({ firstDealer: 0, options: randomOptions(random) })];
  while (all.at(-1)!.phase !== 'gameOver') {
    const result = apply(all.at(-1)!, randomAction(all.at(-1)!, random));
    if (!result.ok) throw new Error(result.error.code);
    all.push(result.state);
  }
  return all;
}

describe('loadGame', () => {
  it('reads back every state of a game unchanged', () => {
    for (const seed of [1, 2, 3]) {
      for (const state of states(seed)) expect(JSON.stringify(loadGame(copy(state)))).toBe(JSON.stringify(state));
    }
  });

  // Kept from the first release. If this fails, saved games in production would fail too: add a
  // conversion to loadGame instead of changing the file.
  it('reads a stored version 1 game and plays it to the end', () => {
    const random = seededRandom(5);
    let state = loadGame(copy(versionOne));
    expect(state.phase).toBe('playing');
    while (state.phase !== 'gameOver') {
      const result = apply(state, randomAction(state, random));
      if (!result.ok) throw new Error(result.error.code);
      state = result.state;
    }
    expect(state.history).toHaveLength(24);
  });

  it('refuses other versions', () => {
    for (const schemaVersion of [0, 2, '1', undefined]) {
      expect(codeOf({ ...copy(versionOne), schemaVersion })).toBe('unknownVersion');
    }
  });

  it('refuses anything that is not a whole game', () => {
    for (const bad of [null, undefined, 'x', 1, []]) expect(codeOf(bad)).toBe('malformed');
    // Every field matters: remove each in turn, at the top and inside the deal.
    for (const key of Object.keys(versionOne).filter((k) => k !== 'schemaVersion')) {
      const saved = copy(versionOne);
      delete saved[key];
      expect([key, codeOf(saved)]).toEqual([key, 'malformed']);
    }
    for (const key of Object.keys(versionOne.deal)) {
      const saved = copy(versionOne);
      delete saved.deal[key];
      expect([key, codeOf(saved)]).toEqual([key, 'malformed']);
    }
  });

  it('refuses a lost or doubled card, and a phase that does not fit', () => {
    const lost = copy(versionOne);
    lost.deal.hands.find((hand: number[]) => hand.length > 0).pop();
    expect(codeOf(lost)).toBe('malformed');
    const doubled = copy(versionOne);
    const hand = doubled.deal.hands.find((held: number[]) => held.length > 1);
    hand[0] = hand[1];
    expect(codeOf(doubled)).toBe('malformed');
    expect(codeOf({ ...copy(versionOne), phase: 'choosingContract' })).toBe('malformed');
    expect(codeOf({ ...copy(versionOne), deal: null })).toBe('malformed');
  });
});
