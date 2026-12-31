import { HAND_SIZE, isValidDeck, rankOf, suitOf, type Card } from './cards.ts';
import { RulesInvariantError } from './errors.ts';
import { illegalCardReason, isLoraPlayable, isTrickDealOver, trickWinnerIndex } from './play.ts';
import { addDealScores, countPasses, scoreLora, scoreTricks, winningSeats } from './scoring.ts';
import {
  CONTRACTS,
  DEALS_PER_GAME,
  DEFAULT_OPTIONS,
  nextSeat,
  perSeat,
  SCHEMA_VERSION,
  SEATS,
  type Action,
  type ApplyResult,
  type Columns,
  type Contract,
  type DealState,
  type DealSummary,
  type GameEvent,
  type GameState,
  type Options,
  type PerSeat,
  type RuleError,
  type Seat,
} from './types.ts';

/** A new game awaiting its first deal. The caller picks the first dealer at random (S4). */
export function createGame(setup: { firstDealer: Seat; options?: Partial<Options> }): GameState {
  if (!SEATS.includes(setup.firstDealer)) {
    throw new RangeError(`firstDealer must be a seat from 0 to 3, got ${setup.firstDealer}`);
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    options: { ...DEFAULT_OPTIONS, ...setup.options },
    phase: 'awaitingDeal',
    dealer: setup.firstDealer,
    totals: [0, 0, 0, 0],
    contractsLeft: perSeat(() => [...CONTRACTS]),
    history: [],
    deal: null,
  };
}

/** Pure: returns a new state and what happened, or why not. The input state is never changed (TR1). */
export function apply(state: GameState, action: Action): ApplyResult {
  switch (action?.type) {
    case 'deal':
      return startDeal(state, action.deck);
    case 'chooseContract':
      return chooseContract(state, action.seat, action.contract);
    case 'playCard':
      return playCard(state, action.seat, action.card);
    case 'pass':
      return pass(state, action.seat);
    default:
      // Unreachable from typed code; a caller that skipped schema checks still gets a named error (TR1).
      return reject({ code: 'unknownAction' });
  }
}

function reject(error: RuleError): ApplyResult {
  return { ok: false, error };
}

function accept(state: GameState, events: GameEvent[]): ApplyResult {
  return { ok: true, state, events };
}

function withHand(hands: PerSeat<readonly Card[]>, seat: Seat, card: Card): PerSeat<readonly Card[]> {
  return perSeat((other) => (other === seat ? hands[other].filter((held) => held !== card) : hands[other]));
}

/** Seat s receives deck[8s] to deck[8s + 7], sorted. */
function startDeal(state: GameState, deck: readonly Card[]): ApplyResult {
  if (state.phase !== 'awaitingDeal') return reject({ code: 'wrongPhase' });
  if (!isValidDeck(deck)) return reject({ code: 'invalidDeck' });

  const chooser = nextSeat(state.dealer);
  const deal: DealState = {
    dealer: state.dealer,
    chooser,
    turn: chooser,
    contract: null,
    hands: perSeat((seat) => deck.slice(seat * HAND_SIZE, (seat + 1) * HAND_SIZE).sort((a, b) => a - b)),
    trick: [],
    tricks: [],
    loraMoves: [],
    startRank: null,
    columns: [0, 0, 0, 0],
  };
  const dealt: GameState = { ...state, phase: 'choosingContract', deal };
  const events: GameEvent[] = [
    { type: 'dealStarted', dealNumber: state.history.length + 1, dealer: state.dealer, chooser },
  ];

  // C4: the last contract is assigned without asking.
  const [only, ...others] = state.contractsLeft[chooser];
  if (only !== undefined && others.length === 0) {
    return accept(setContract(dealt, deal, only, true, events), events);
  }
  return accept(dealt, events);
}

function setContract(
  state: GameState,
  deal: DealState,
  contract: Contract,
  automatic: boolean,
  events: GameEvent[],
): GameState {
  events.push({ type: 'contractChosen', seat: deal.chooser, contract, automatic });
  return {
    ...state,
    phase: 'playing',
    contractsLeft: perSeat((seat) =>
      seat === deal.chooser
        ? state.contractsLeft[seat].filter((left) => left !== contract)
        : state.contractsLeft[seat],
    ),
    deal: { ...deal, contract },
  };
}

function chooseContract(state: GameState, seat: Seat, contract: Contract): ApplyResult {
  const { deal } = state;
  if (state.phase !== 'choosingContract' || deal === null) return reject({ code: 'wrongPhase' });
  if (seat !== deal.chooser) return reject({ code: 'notYourTurn' });
  if (!state.contractsLeft[seat].includes(contract)) return reject({ code: 'contractUnavailable' }); // C3
  const events: GameEvent[] = [];
  return accept(setContract(state, deal, contract, false, events), events);
}

function playCard(state: GameState, seat: Seat, card: Card): ApplyResult {
  const { deal } = state;
  if (state.phase !== 'playing' || deal === null || deal.contract === null) return reject({ code: 'wrongPhase' });
  if (seat !== deal.turn) return reject({ code: 'notYourTurn' });
  const hand = deal.hands[seat];
  if (!hand.includes(card)) return reject({ code: 'cardNotInHand' });
  const reason = illegalCardReason(deal, hand, card);
  if (reason !== null) return reject({ code: 'illegalCard', reason }); // X8

  const events: GameEvent[] = [{ type: 'cardPlayed', seat, card }];
  const hands = withHand(deal.hands, seat, card);

  if (deal.contract === 'lora') {
    const suit = suitOf(card);
    const columns: Columns = perSeat((column) => deal.columns[column] + (column === suit ? 1 : 0));
    const next: DealState = {
      ...deal,
      hands,
      columns,
      startRank: deal.startRank ?? rankOf(card),
      loraMoves: [...deal.loraMoves, { seat, card }],
      turn: nextSeat(seat),
    };
    if (hands[seat].length > 0) return accept({ ...state, deal: next }, events);
    // L8
    const scores = scoreLora(perSeat((other) => hands[other].length), countPasses(next.loraMoves));
    return accept(finishDeal(state, next, deal.contract, scores, events), events);
  }

  const trick = [...deal.trick, { seat, card }];
  if (trick.length < 4) {
    return accept({ ...state, deal: { ...deal, hands, trick, turn: nextSeat(seat) } }, events);
  }
  const winningPlay = trick[trickWinnerIndex(trick.map((play) => play.card))] as (typeof trick)[number];
  const winner = winningPlay.seat;
  const tricks = [...deal.tricks, { plays: trick, winner }];
  events.push({ type: 'trickWon', winner, plays: trick });
  const next: DealState = { ...deal, hands, trick: [], tricks, turn: winner }; // T6
  if (!isTrickDealOver(deal.contract, tricks)) return accept({ ...state, deal: next }, events);
  const scores = scoreTricks(deal.contract, tricks, state.options);
  return accept(finishDeal(state, next, deal.contract, scores, events), events);
}

/** Legal only with no playable card (L6, L7). The server issues it (TR12). */
function pass(state: GameState, seat: Seat): ApplyResult {
  const { deal } = state;
  if (state.phase !== 'playing' || deal === null) return reject({ code: 'wrongPhase' });
  if (seat !== deal.turn) return reject({ code: 'notYourTurn' });
  if (
    deal.contract !== 'lora' ||
    deal.hands[seat].some((card) => isLoraPlayable(card, deal.startRank, deal.columns))
  ) {
    return reject({ code: 'passNotAllowed' });
  }
  // X6: some seat always holds the next card of an unfinished column.
  if (deal.loraMoves.length >= 3 && deal.loraMoves.slice(-3).every((move) => move.card === null)) {
    throw new RulesInvariantError('allPassed', 'All four seats passed in a row');
  }
  const next: DealState = {
    ...deal,
    loraMoves: [...deal.loraMoves, { seat, card: null }],
    turn: nextSeat(seat),
  };
  return accept({ ...state, deal: next }, [{ type: 'passed', seat }]);
}

function finishDeal(
  state: GameState,
  deal: DealState,
  contract: Contract,
  scores: PerSeat<number>,
  events: GameEvent[],
): GameState {
  const { totals, reset } = addDealScores(state.totals, scores, state.options);
  const summary: DealSummary = {
    dealNumber: state.history.length + 1,
    dealer: deal.dealer,
    chooser: deal.chooser,
    contract,
    scores,
    totals,
    reset,
  };
  const history = [...state.history, summary];
  const over = history.length === DEALS_PER_GAME; // E1
  events.push({ type: 'dealEnded', summary });
  if (over) events.push({ type: 'gameEnded', totals, winners: winningSeats(totals) });
  return {
    ...state,
    phase: over ? 'gameOver' : 'awaitingDeal',
    dealer: nextSeat(deal.dealer), // S7
    totals,
    history,
    deal,
  };
}
