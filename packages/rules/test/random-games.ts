// TR71: whole games of random legal moves, checked after every action.
// Expected values are worked out here, independently of the scoring functions.
import { expect, it } from 'vitest';
import {
  apply,
  CONTRACTS,
  createGame,
  legalMoves,
  newDeck,
  SEATS,
  viewFor,
  type Card,
  type DealState,
  type DealSummary,
  type GameState,
  type PerSeat,
  type RandomInt,
  type Seat,
} from '../src/index.ts';
import { randomAction, randomOptions, seededRandom, seatsFrom } from './helpers.ts';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function fail(message: string): never {
  throw new Error(message);
}

/** Every card is in exactly one place: a hand, the trick, a taken trick or a column. */
function checkCards(deal: DealState): void {
  const seen = new Uint8Array(32);
  let count = 0;
  const see = (card: Card) => {
    if (seen[card] !== 0) fail(`card ${card} is in two places`);
    seen[card] = 1;
    count++;
  };
  for (const hand of deal.hands) hand.forEach(see);
  for (const play of deal.trick) see(play.card);
  for (const trick of deal.tricks) for (const play of trick.plays) see(play.card);
  for (const move of deal.loraMoves) if (move.card !== null) see(move.card);
  if (count !== 32) fail(`${count} cards instead of 32`);
  const inColumns = deal.columns[0] + deal.columns[1] + deal.columns[2] + deal.columns[3];
  if (inColumns !== deal.loraMoves.filter((move) => move.card !== null).length) fail('columns do not match plays');
}

/** P1-P10 with O1-O3, recomputed from the cards. */
function expectedScores(state: GameState, deal: DealState): number[] {
  const { plusPenalty, minusBonus, kingLastTrick } = state.options;
  if (deal.contract === 'lora') {
    return SEATS.map((seat) => {
      const passes = deal.loraMoves.filter((m) => m.seat === seat && m.card === null).length;
      const left = deal.hands[seat].length;
      if (left === 0) return passes === 0 ? -8 : 0;
      return passes + left;
    });
  }
  for (const trick of deal.tricks) {
    const led = trick.plays[0]!;
    const best = Math.max(...trick.plays.filter((p) => p.card >> 3 === led.card >> 3).map((p) => p.card));
    if (trick.plays.find((p) => p.card === best)!.seat !== trick.winner) fail('wrong trick winner');
  }
  const takenBy = (seat: Seat) => deal.tricks.filter((t) => t.winner === seat).flatMap((t) => t.plays.map((p) => p.card));
  const scores = SEATS.map((seat) => {
    const won = deal.tricks.filter((t) => t.winner === seat).length;
    const taken = takenBy(seat);
    const hearts = taken.filter((c) => c >> 3 === 2).length;
    const queens = taken.filter((c) => (c & 7) === 5).length;
    switch (deal.contract) {
      case 'plus':
        return won > 0 ? -won : plusPenalty ? 8 : 0;
      case 'minus':
        return won > 0 ? won : minusBonus ? -8 : 0;
      case 'kupe':
        return hearts === 8 ? -8 : hearts;
      case 'dame':
        return queens * 2;
      default: {
        const king = 2 * 8 + 6;
        const last = deal.tricks[7]!;
        const lastHasKing = last.plays.some((p) => p.card === king);
        if (kingLastTrick && lastHasKing && last.winner === seat) return 16;
        return (taken.includes(king) ? 4 : 0) + (last.winner === seat ? 4 : 0);
      }
    }
  });
  // The sums stated in P1-P6.
  const sum = scores.reduce((a, b) => a + b, 0);
  const noTricks = SEATS.filter((seat) => deal.tricks.every((t) => t.winner !== seat)).length;
  const last = deal.tricks[deal.tricks.length - 1]!;
  const sixteen = kingLastTrick && last.plays.some((p) => p.card === 22);
  const stated = {
    plus: -8 + (plusPenalty ? 8 * noTricks : 0),
    minus: 8 - (minusBonus ? 8 * noTricks : 0),
    kupe: scores.includes(-8) ? -8 : 8,
    dame: 8,
    kraljKupa: sixteen ? 16 : 8,
  }[deal.contract!];
  if (sum !== stated) fail(`${deal.contract} scores sum to ${sum}, expected ${stated}`);
  return scores;
}

function checkTrickDealLength(deal: DealState): void {
  const taken = deal.tricks.flatMap((t) => t.plays.map((p) => p.card));
  const before = deal.tricks.slice(0, -1).flatMap((t) => t.plays.map((p) => p.card));
  const count = (cards: Card[]) =>
    deal.contract === 'kupe'
      ? cards.filter((c) => c >> 3 === 2).length === 8
      : cards.filter((c) => (c & 7) === 5).length === 4;
  if (deal.contract === 'kupe' || deal.contract === 'dame') {
    if (!count(taken) || count(before)) fail(`${deal.contract} ended at the wrong trick (T8)`);
  } else if (deal.tricks.length !== 8) {
    fail(`${deal.contract} ended before eight tricks (T7)`);
  }
}

function checkDealEnd(before: GameState, after: GameState, summary: DealSummary): void {
  const deal = after.deal!;
  if (deal.contract === 'lora') {
    if (deal.hands.filter((hand) => hand.length === 0).length !== 1) fail('Lora ends when one hand empties');
  } else {
    checkTrickDealLength(deal);
  }
  const scores = expectedScores(after, deal);
  expect(summary.scores).toEqual(scores);
  const sums = SEATS.map((seat) => before.totals[seat] + scores[seat]!);
  const totals = sums.map((total) => (after.options.ruleOf50 && total === 50 ? 0 : total));
  expect(after.totals).toEqual(totals);
  expect(summary.totals).toEqual(totals);
  expect(summary.reset).toEqual(SEATS.filter((seat) => after.options.ruleOf50 && sums[seat] === 50));
}

/** legalMoves and apply agree about every card in the hand of the seat to play. */
function checkLegality(state: GameState): void {
  const seat = state.deal!.turn;
  const moves = legalMoves(viewFor(state, seat));
  if (!moves.yourTurn) fail('the seat to play has no legal moves');
  if (moves.legal.length + moves.illegal.length !== state.deal!.hands[seat].length) fail('a card is unaccounted for');
  for (const card of moves.legal) {
    if (!apply(state, { type: 'playCard', seat, card }).ok) fail(`legal card ${card} was refused`);
  }
  for (const { card, reason } of moves.illegal) {
    const result = apply(state, { type: 'playCard', seat, card });
    expect(result).toEqual({ ok: false, error: { code: 'illegalCard', reason } });
  }
  if (apply(state, { type: 'pass', seat }).ok !== moves.mustPass) fail('pass and legal cards disagree');
}

function playGame(random: RandomInt): void {
  const firstDealer = random(4) as Seat;
  let state = deepFreeze(createGame({ firstDealer, options: randomOptions(random) }));
  const dealers: PerSeat<Seat> = seatsFrom(firstDealer);
  const sample = random(20) === 0;

  for (let actions = 0; state.phase !== 'gameOver'; actions++) {
    if (actions > 2000) fail('the game does not end');
    if (sample && state.phase === 'playing') checkLegality(state);
    // Freezing makes any write to the input state throw.
    const result = apply(state, randomAction(state, random));
    if (!result.ok) fail(`a legal action was refused: ${result.error.code}`);
    const next = deepFreeze(result.state);
    checkCards(next.deal!);

    for (const event of result.events) {
      if (event.type === 'dealStarted') {
        const dealer = dealers[(event.dealNumber - 1) % 4]!;
        if (event.dealNumber !== next.history.length + 1) fail('wrong deal number');
        if (event.dealer !== dealer || event.chooser !== (dealer + 1) % 4) fail('wrong dealer rotation (S7)');
      }
      if (event.type === 'dealEnded') checkDealEnd(state, next, event.summary);
    }
    state = next;
  }

  expect(state.history).toHaveLength(24);
  for (const seat of SEATS) {
    const chosen = state.history.filter((d) => d.chooser === seat).map((d) => d.contract);
    expect(chosen.sort()).toEqual([...CONTRACTS].sort());
    expect(state.contractsLeft[seat]).toEqual([]);
  }
  expect(JSON.parse(JSON.stringify(state))).toStrictEqual(state);
  expect(apply(state, { type: 'deal', deck: newDeck() })).toEqual({ ok: false, error: { code: 'wrongPhase' } });
}

export function randomGames(seed: number, games: number): void {
  it(`${games} random games from seed ${seed}`, () => {
    const random = seededRandom(seed);
    for (let game = 0; game < games; game++) playGame(random);
  }, 60_000);
}
