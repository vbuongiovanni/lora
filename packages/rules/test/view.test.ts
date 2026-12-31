// TR3, TR4, TR72: what a seat can see, and what the legal moves say.
import { describe, expect, it } from 'vitest';
import {
  apply,
  createGame,
  legalMoves,
  SEATS,
  shuffle,
  viewFor,
  type Card,
  type DealState,
  type GameState,
  type RandomInt,
  type Seat,
  type SeatView,
} from '../src/index.ts';
import {
  card,
  finishCurrentDeal,
  playCards,
  randomAction,
  randomOptions,
  seededRandom,
  startContract,
} from './helpers.ts';

/**
 * The same state with the cards a seat cannot see dealt differently among the other seats, hand sizes
 * unchanged. Null when that is impossible. A view that depends on anything hidden will differ.
 */
function reshuffleHidden(state: GameState, keep: readonly Seat[], random: RandomInt): GameState | null {
  const deal = state.deal;
  if (deal === null) return null;
  const others = SEATS.filter((seat) => !keep.includes(seat));
  if (others.filter((seat) => deal.hands[seat].length > 0).length < 2) return null;
  const pool = others.flatMap((seat) => deal.hands[seat]);
  for (;;) {
    const mixed = shuffle(pool, random);
    const hands: [Card[], Card[], Card[], Card[]] = [[], [], [], []];
    for (const seat of SEATS) {
      hands[seat] = keep.includes(seat)
        ? [...deal.hands[seat]]
        : mixed.splice(0, deal.hands[seat].length).sort((a, b) => a - b);
    }
    if (JSON.stringify(hands) !== JSON.stringify(deal.hands)) {
      return { ...state, deal: { ...deal, hands } satisfies DealState };
    }
  }
}

/** States where the serialised view changes although only hidden cards moved. */
function findLeaks(view: (state: GameState, seat: Seat) => unknown, seed: number) {
  const random = seededRandom(seed);
  let checked = 0;
  let leaked = 0;
  const phases = new Set<string>();
  for (let game = 0; game < 6; game++) {
    let state = createGame({ firstDealer: 0, options: randomOptions(random) });
    while (state.phase !== 'gameOver') {
      for (const seat of SEATS) {
        const other = reshuffleHidden(state, [seat], random);
        if (other === null) continue;
        checked++;
        phases.add(`${state.phase}:${state.deal!.contract}`);
        if (JSON.stringify(view(state, seat)) !== JSON.stringify(view(other, seat))) leaked++;
      }
      const result = apply(state, randomAction(state, random));
      if (!result.ok) throw new Error(result.error.code);
      state = result.state;
    }
  }
  return { checked, leaked, phases };
}

describe('a view reveals nothing the seat should not know', () => {
  it('viewFor, in every phase and contract', () => {
    const { checked, leaked, phases } = findLeaks(viewFor, 11);
    expect(leaked).toBe(0);
    expect(checked).toBeGreaterThan(10_000);
    for (const contract of ['plus', 'minus', 'kupe', 'dame', 'kraljKupa', 'lora']) {
      expect(phases).toContain(`playing:${contract}`);
    }
    expect(phases).toContain('choosingContract:null');
    expect(phases).toContain('awaitingDeal:lora');
  });

  // Proof that the check above can fail.
  it.each<[string, (state: GameState, seat: Seat) => unknown]>([
    ['the whole state', (state) => state],
    ['all hands', (state, seat) => ({ ...viewFor(state, seat), hands: state.deal?.hands })],
    [
      "one card of the next seat's hand",
      (state, seat) => ({ ...viewFor(state, seat), peek: state.deal?.hands[(seat + 1) % 4]?.[0] }),
    ],
    [
      'only how many hearts another seat holds',
      (state, seat) => ({
        ...viewFor(state, seat),
        hint: state.deal?.hands[(seat + 2) % 4]?.filter((c) => c >> 3 === 2).length,
      }),
    ],
  ])('catches a view that leaks %s', (_name, leaky) => {
    const { checked, leaked } = findLeaks(leaky, 11);
    expect(leaked).toBeGreaterThan(checked / 10);
  });

  it('events carry nothing hidden either', () => {
    const random = seededRandom(12);
    let checked = 0;
    let state = createGame({ firstDealer: 1 });
    while (state.phase !== 'gameOver') {
      const action = randomAction(state, random);
      const result = apply(state, action);
      if (!result.ok) throw new Error(result.error.code);
      // Everyone gets the events, so only the acting seat's hand may show through.
      const actor = 'seat' in action ? [action.seat] : [];
      const other = reshuffleHidden(state, actor, random);
      if (other !== null) {
        const again = apply(other, action);
        expect(again.ok && again.events).toEqual(result.events);
        checked++;
      }
      state = result.state;
    }
    expect(checked).toBeGreaterThan(400);
  });

  it('holds only the listed fields', () => {
    const view = viewFor(startContract('plus', {}), 2);
    expect(Object.keys(view).sort()).toEqual(
      ['contractsLeft', 'deal', 'dealer', 'history', 'options', 'phase', 'schemaVersion', 'seat', 'totals'],
    );
    expect(Object.keys(view.deal!).sort()).toEqual(
      ['chooser', 'columns', 'contract', 'dealer', 'hand', 'handSizes', 'loraMoves', 'points', 'startRank', 'trick', 'tricks', 'turn'],
    );
  });

  it('copies the hand, so changing it does not change the game', () => {
    const state = startContract('plus', {});
    const before = JSON.stringify(state);
    (viewFor(state, 0).deal!.hand as Card[]).length = 0;
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('public history (B2, Q3)', () => {
  it('lists tricks with who played what, and the points so far', () => {
    const state = playCards(startContract('dame', { 0: 'AC', 1: 'QC', 2: '7C', 3: '8C' }), 'AC QC 7C 8C');
    const view: SeatView = viewFor(state, 3);
    expect(view.deal!.tricks).toEqual([
      {
        winner: 0,
        plays: [
          { seat: 0, card: card('AC') },
          { seat: 1, card: card('QC') },
          { seat: 2, card: card('7C') },
          { seat: 3, card: card('8C') },
        ],
      },
    ]);
    expect(view.deal!.points).toEqual([2, 0, 0, 0]);
    expect(view.deal!.handSizes).toEqual([7, 7, 7, 7]);
  });

  it('lists Lora plays and passes in order', () => {
    let state = playCards(startContract('lora', { 0: 'QD', 1: '7C 7D 7H 7S 8C 8D 8H 8S' }), 'QD');
    const result = apply(state, { type: 'pass', seat: 1 });
    if (!result.ok) throw new Error(result.error.code);
    state = result.state;
    expect(viewFor(state, 3).deal!.loraMoves).toEqual([
      { seat: 0, card: card('QD') },
      { seat: 1, card: null },
    ]);
  });

  it('keeps finished deals for the final screen', () => {
    const state = finishCurrentDeal(startContract('minus', {}));
    expect(viewFor(state, 1).history).toEqual(state.history);
  });
});

describe('legalMoves (A9-A12)', () => {
  const dealt = startContract('minus', { 0: '10H', 1: 'KH 7S' });

  it('says when it is not a seat’s turn, so nothing is highlighted', () => {
    expect(legalMoves(viewFor(dealt, 1))).toEqual({ yourTurn: false });
    expect(legalMoves(viewFor(createGame({ firstDealer: 0 }), 0))).toEqual({ yourTurn: false });
    expect(legalMoves(viewFor(finishCurrentDeal(dealt), 0))).toEqual({ yourTurn: false });
  });

  it('gives a reason for every card that is not legal', () => {
    const moves = legalMoves(viewFor(playCards(dealt, '10H'), 1));
    if (!moves.yourTurn) throw new Error('expected seat 1 to play');
    expect(moves.legal).toContain(card('KH'));
    expect(moves.illegal).toContainEqual({ card: card('7S'), reason: 'mustFollowSuit' });
    expect(moves.legal.length + moves.illegal.length).toBe(8);
    expect(moves.mustPass).toBe(false);
  });

  it('works from a view that has been through JSON', () => {
    const view = viewFor(playCards(dealt, '10H'), 1);
    expect(legalMoves(JSON.parse(JSON.stringify(view)) as SeatView)).toEqual(legalMoves(view));
  });
});
