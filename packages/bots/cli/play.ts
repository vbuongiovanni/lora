// One person against three computer players, a full game of 24 deals, in the terminal.
//
//   npm run play -- [--seed 7] [--options plusPenalty,ruleOf50 | all] [--auto]
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import {
  apply,
  createGame,
  CONTRACTS,
  DEALS_PER_GAME,
  DEFAULT_OPTIONS,
  legalMoves,
  makeCard,
  rankOf,
  rankSeats,
  SEATS,
  shuffledDeck,
  suitOf,
  viewFor,
  winningSeats,
  type Action,
  type Card,
  type Contract,
  type GameEvent,
  type GameState,
  type IllegalReason,
  type Options,
  type Rank,
  type Seat,
  type SeatView,
  type Suit,
} from '@lora/rules';
import { chooseCard, chooseContract, contractInput, playInput, seededRandom } from '../src/index.ts';

const RANKS = ['7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['♣', '♦', '♥', '♠'];
const SUIT_LETTERS = ['C', 'D', 'H', 'S'];
const SUIT_NAMES = ['clubs', 'diamonds', 'hearts', 'spades'];
/** The person sits in seat 0. Turns pass to the left (S6). */
const PERSON: Seat = 0;
const NAMES = ['You', 'Left (computer)', 'Across (computer)', 'Right (computer)'];
const SHORT = ['You', 'Left', 'Across', 'Right'];

const CONTRACT_TEXT: Record<Contract, string> = {
  plus: 'Plus: take tricks, each is worth -1',
  minus: 'Minus: avoid tricks, each costs 1',
  kupe: 'Kupe: avoid hearts (1 each), or take all eight for -8',
  dame: 'Dame: avoid Queens, 2 each',
  kraljKupa: 'Kralj kupa i zadnja ruka: avoid the King of hearts (4) and the last trick (4)',
  lora: 'Lora: build the columns and get rid of your cards first',
};

const USAGE = `usage: npm run play -- [--seed N] [--options LIST] [--auto]
  --seed N        repeat a game: same number, same cards
  --options LIST  optional rules, comma separated, or "all": ${Object.keys(DEFAULT_OPTIONS).join(', ')}
  --auto          the computer plays your seat too`;

/** Thrown when there is no more input to read. */
class EndOfInput extends Error {}
/** A mistake on the command line. */
class UsageError extends Error {}

const name = (card: Card): string => RANKS[rankOf(card)]! + SUITS[suitOf(card)]!;
const names = (cards: readonly Card[]): string => cards.map(name).join(' ');

/** "10H", "th" or "q♥"; null if it is not a card. */
function parseCard(text: string): Card | null {
  const match = /^(10|[789TJQKA])\s*([CDHS♣♦♥♠])$/.exec(text.trim().toUpperCase());
  if (match === null) return null;
  const rank = RANKS.indexOf(match[1] === 'T' ? '10' : match[1]!);
  const letter = SUIT_LETTERS.indexOf(match[2]!);
  const suit = letter >= 0 ? letter : SUITS.indexOf(match[2]!);
  return makeCard(suit as Suit, rank as Rank);
}

function parseOptions(list: string | undefined): Options {
  const options: { -readonly [K in keyof Options]: Options[K] } = { ...DEFAULT_OPTIONS };
  for (const word of (list ?? '').split(',').map((w) => w.trim())) {
    if (word === '') continue;
    const keys = Object.keys(options) as (keyof Options)[];
    const chosen = word === 'all' ? keys : keys.filter((key) => key.toLowerCase() === word.toLowerCase());
    if (chosen.length === 0) throw new UsageError(`unknown option "${word}"`);
    for (const key of chosen) options[key] = true;
  }
  return options;
}

function whyNot(view: SeatView, card: Card, reason: IllegalReason): string {
  const deal = view.deal!;
  const suit = suitOf(card);
  if (reason === 'mustFollowSuit') {
    return `${name(card)} cannot be played: you must follow ${SUIT_NAMES[suitOf(deal.trick[0]!.card)]}.`;
  }
  if (reason === 'columnNeedsStartRank') {
    return `${name(card)} cannot be played: the ${SUIT_NAMES[suit]} column has to start with ${RANKS[deal.startRank!]}${SUITS[suit]}.`;
  }
  const next = makeCard(suit, ((deal.startRank! + deal.columns[suit]) % 8) as Rank);
  return deal.columns[suit] === 8
    ? `${name(card)} cannot be played: the ${SUIT_NAMES[suit]} column is full.`
    : `${name(card)} cannot be played: the next ${SUIT_NAMES[suit]} card is ${name(next)}.`;
}

function columnsText(view: SeatView): string {
  const deal = view.deal!;
  if (deal.startRank === null) return '  Columns: none yet. The first card sets the starting rank.';
  const rows = SUITS.map((symbol, suit) => {
    const placed = Array.from({ length: deal.columns[suit as Suit] }, (_, i) => RANKS[(deal.startRank! + i) % 8]);
    return `    ${symbol}  ${placed.length === 0 ? '-' : placed.join(' ')}`;
  });
  return [`  Columns (start at ${RANKS[deal.startRank]}):`, ...rows].join('\n');
}

/** Playable cards carry a number in brackets; the others sit in parentheses (A10). */
function handText(view: SeatView): string {
  const moves = legalMoves(view);
  const hand = view.deal!.hand;
  if (!moves.yourTurn) return names(hand);
  let number = 0;
  return hand.map((card) => (moves.legal.includes(card) ? `[${++number}] ${name(card)}` : `(${name(card)})`)).join('  ');
}

function describe(event: GameEvent): string | null {
  switch (event.type) {
    case 'dealStarted':
      return `\n=== Deal ${event.dealNumber} of ${DEALS_PER_GAME}. Dealer: ${NAMES[event.dealer]}. ${NAMES[event.chooser]} to choose. ===`;
    case 'contractChosen':
      return `${NAMES[event.seat]}: ${CONTRACT_TEXT[event.contract]}${event.automatic ? ' (the last one left)' : ''}`;
    case 'cardPlayed':
      return `${does(event.seat, 'play')} ${name(event.card)}`;
    case 'passed':
      return `${does(event.seat, 'pass', 'passes')} (+1)`;
    case 'trickWon':
      return `  ${SHORT[event.winner]} took the trick: ${names(event.plays.map((play) => play.card))}`;
    default:
      return null;
  }
}

/** "You pass", "Left passes". */
const does = (seat: Seat, verb: string, verbs = `${verb}s`): string =>
  `  ${SHORT[seat]!.padEnd(7)}${seat === PERSON ? verb : verbs}`;

function scoreTable(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map((cell, i) => (i === 0 ? cell.padEnd(16) : cell.padStart(8))).join('')).join('\n');
}

const signed = (score: number): string => (score > 0 ? `+${score}` : String(score));

function dealSummaryText(state: GameState): string {
  const summary = state.history.at(-1)!;
  const rows = [
    ['', ...SHORT],
    ['This deal', ...summary.scores.map(signed)],
    ['Total', ...summary.totals.map(String)],
  ];
  const reset = summary.reset.map((seat) => `\n${NAMES[seat]}: a total of exactly 50 goes back to 0.`).join('');
  return `\n${scoreTable(rows)}${reset}`;
}

function finalText(state: GameState): string {
  const rows = [
    ['Deal', ...SHORT],
    ...state.history.map((d) => [
      `${String(d.dealNumber).padStart(2)} ${d.contract}`,
      ...d.scores.map((score, seat) => signed(score) + (d.reset.includes(seat as Seat) ? '*' : '')),
    ]),
    ['Total', ...state.totals.map(String)],
  ];
  const ranking = rankSeats(state.totals).map((s) => `  ${s.place}. ${NAMES[s.seat]!.padEnd(18)} ${s.total}`);
  const winners = winningSeats(state.totals).map((seat) => NAMES[seat]);
  return [
    '\n=== Game over ===',
    scoreTable(rows),
    ...(state.history.some((d) => d.reset.length > 0) ? ['* total was exactly 50 and went back to 0'] : []),
    '\nFinal ranking (lowest total wins):',
    ...ranking,
    `\n${winners.length === 1 ? 'Winner' : 'Winners'}: ${winners.join(', ')}`,
  ].join('\n');
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      seed: { type: 'string' },
      options: { type: 'string' },
      auto: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const seed = values.seed === undefined ? Math.floor(Math.random() * 1_000_000) : Number(values.seed);
  if (!Number.isSafeInteger(seed)) throw new UsageError(`--seed must be a whole number, got "${values.seed}"`);
  const options = parseOptions(values.options);
  const auto = values.auto;

  const cards = seededRandom(seed);
  const computer = seededRandom(seed ^ 0x5eed);
  const input = auto ? null : createInterface({ input: process.stdin, terminal: false });
  // The iterator keeps every line, so piped input is not lost between questions.
  const lines = input?.[Symbol.asyncIterator]();

  async function ask(prompt: string): Promise<string> {
    process.stdout.write(prompt);
    const line = await lines!.next();
    if (line.done) throw new EndOfInput();
    const text = String(line.value).trim();
    if (!process.stdin.isTTY) console.log(text);
    if (/^(quit|exit)$/i.test(text)) throw new EndOfInput();
    return text;
  }

  async function askContract(view: SeatView): Promise<Contract> {
    const available = view.contractsLeft[PERSON];
    console.log(`\nYour hand: ${names(view.deal!.hand)}`);
    console.log('Choose a contract:');
    available.forEach((contract, i) => console.log(`  ${i + 1}. ${CONTRACT_TEXT[contract]}`));
    for (;;) {
      const answer = await ask('Contract number or name> ');
      const chosen =
        available[Number(answer) - 1] ??
        available.find((contract) => contract.toLowerCase() === answer.toLowerCase());
      if (chosen !== undefined) return chosen;
      const used = CONTRACTS.find((contract) => contract.toLowerCase() === answer.toLowerCase());
      console.log(used === undefined ? `Type a number from 1 to ${available.length}.` : `You have already used ${used}.`);
    }
  }

  async function askCard(view: SeatView): Promise<Card> {
    const deal = view.deal!;
    const moves = legalMoves(view);
    if (!moves.yourTurn) throw new Error('not your turn');
    console.log('');
    if (deal.contract === 'lora') console.log(columnsText(view));
    else {
      const table = deal.trick.map((play) => `${SHORT[play.seat]} ${name(play.card)}`).join(', ');
      console.log(`  Table: ${table === '' ? 'empty, you lead' : table}`);
    }
    const counts = SEATS.slice(1).map((seat) => `${SHORT[seat]} ${deal.handSizes[seat]}`);
    console.log(`  Cards held: ${counts.join(', ')}. Points this deal: ${deal.points.map((p, i) => `${SHORT[i]} ${p}`).join(', ')}.`);
    console.log(`  Your hand: ${handText(view)}`);
    for (;;) {
      const answer = await ask('Card (number or e.g. QH)> ');
      const numbered = /^\d+$/.test(answer) ? moves.legal[Number(answer) - 1] : undefined;
      const card = numbered ?? parseCard(answer);
      if (card === null) console.log('Type the number in brackets, or a card such as 10S, QH or AC.');
      else if (!deal.hand.includes(card)) console.log(`${name(card)} is not in your hand.`);
      else {
        const refused = moves.illegal.find((move) => move.card === card);
        if (refused === undefined) return card;
        console.log(whyNot(view, card, refused.reason));
      }
    }
  }

  let state = createGame({ firstDealer: cards(4) as Seat, options });
  const on = Object.entries(options).filter(([, value]) => value).map(([key]) => key);
  console.log(`Lora. Seed ${seed}. Optional rules: ${on.join(', ') || 'none'}.`);
  console.log('Turns pass to the left. Playable cards have a number in brackets; (cards in parentheses) cannot be played.');

  try {
    while (state.phase !== 'gameOver') {
      let action: Action;
      const { deal } = state;
      if (state.phase === 'awaitingDeal') {
        action = { type: 'deal', deck: shuffledDeck(cards) };
      } else if (state.phase === 'choosingContract') {
        const seat = deal!.chooser;
        const view = viewFor(state, seat);
        const contract =
          seat === PERSON && !auto ? await askContract(view) : chooseContract(contractInput(view), computer);
        action = { type: 'chooseContract', seat, contract };
      } else {
        const seat = deal!.turn;
        const view = viewFor(state, seat);
        const moves = legalMoves(view);
        if (moves.yourTurn && moves.mustPass) {
          action = { type: 'pass', seat };
        } else if (seat === PERSON && !auto) {
          action = { type: 'playCard', seat, card: await askCard(view) };
        } else {
          action = { type: 'playCard', seat, card: chooseCard(playInput(view), computer) };
        }
      }

      const result = apply(state, action);
      if (!result.ok) throw new Error(`${JSON.stringify(action)} was refused: ${result.error.code}`);
      state = result.state;
      for (const event of result.events) {
        const text = describe(event);
        if (text !== null) console.log(text);
        // In auto mode the hand is shown once, when the deal starts, so the game can be followed.
        if (auto && event.type === 'contractChosen') console.log(`Your hand: ${names(viewFor(state, PERSON).deal!.hand)}`);
        if (event.type === 'dealEnded') console.log(dealSummaryText(state));
      }
    }
    console.log(finalText(state));
  } finally {
    input?.close();
  }
}

try {
  await main();
} catch (error) {
  if (error instanceof EndOfInput) {
    console.log('\nInput ended. The game is abandoned.');
  } else if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
