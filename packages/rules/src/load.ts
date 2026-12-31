// Reads back a saved game (TR5). Saved rows outlive releases, so nothing about them is assumed.
import { DECK_SIZE, isValidDeck } from './cards.ts';
import { SavedGameError } from './errors.ts';
import { CONTRACTS, DEALS_PER_GAME, DEFAULT_OPTIONS, SCHEMA_VERSION, type GameState, type Phase } from './types.ts';

type Fields = Readonly<Record<string, unknown>>;

const PHASES: readonly Phase[] = ['awaitingDeal', 'choosingContract', 'playing', 'gameOver'];

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isWhole = (value: unknown, min: number, max: number): boolean =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const isSeat = (value: unknown): boolean => isWhole(value, 0, 3);
const isCard = (value: unknown): boolean => isWhole(value, 0, DECK_SIZE - 1);
const isContract = (value: unknown): boolean => (CONTRACTS as readonly unknown[]).includes(value);
const isList = (value: unknown, item: (entry: unknown) => boolean): value is readonly unknown[] =>
  Array.isArray(value) && value.every(item);
const isFour = (value: unknown, item: (entry: unknown) => boolean): value is readonly unknown[] =>
  isList(value, item) && value.length === 4;
const isPlay = (value: unknown): boolean => isObject(value) && isSeat(value.seat) && isCard(value.card);

function check(condition: boolean, what: string): asserts condition {
  if (!condition) throw new SavedGameError('malformed', `Saved game has a bad ${what}`);
}

function checkDeal(deal: unknown): void {
  check(isObject(deal), 'deal');
  check(isSeat(deal.dealer) && isSeat(deal.chooser) && isSeat(deal.turn), 'seat in the deal');
  check(deal.contract === null || isContract(deal.contract), 'contract');
  check(isFour(deal.hands, (hand) => isList(hand, isCard)), 'hand');
  check(isList(deal.trick, isPlay) && deal.trick.length < 4, 'trick in progress');
  check(
    isList(deal.tricks, (t) => isObject(t) && isFour(t.plays, isPlay) && isSeat(t.winner)),
    'finished trick',
  );
  check(
    isList(deal.loraMoves, (m) => isObject(m) && isSeat(m.seat) && (m.card === null || isCard(m.card))),
    'Lora move',
  );
  check(deal.startRank === null || isWhole(deal.startRank, 0, 7), 'starting rank');
  check(isFour(deal.columns, (n) => isWhole(n, 0, 8)), 'column');

  const played = [
    ...deal.trick,
    ...deal.tricks.flatMap((trick) => (trick as { plays: unknown[] }).plays),
    ...deal.loraMoves,
  ].map((play) => (play as { card: unknown }).card);
  check(isValidDeck([...deal.hands.flat(), ...played.filter((card) => card !== null)]), 'set of cards');
}

/**
 * Takes the parsed JSON of a saved GameState and returns it, or throws SavedGameError. When the
 * schema changes, raise SCHEMA_VERSION and convert the previous version here before checking it.
 */
export function loadGame(saved: unknown): GameState {
  check(isObject(saved), 'shape');
  if (saved.schemaVersion !== SCHEMA_VERSION) {
    throw new SavedGameError('unknownVersion', `Cannot read saved game version ${String(saved.schemaVersion)}`);
  }
  const { options, phase, history, deal } = saved;
  check(isObject(options), 'options');
  check(Object.keys(DEFAULT_OPTIONS).every((key) => typeof options[key] === 'boolean'), 'option');
  check((PHASES as readonly unknown[]).includes(phase), 'phase');
  check(isSeat(saved.dealer), 'dealer');
  check(isFour(saved.totals, Number.isInteger), 'total');
  check(isFour(saved.contractsLeft, (left) => isList(left, isContract)), 'contracts left');
  check(
    isList(
      history,
      (d) =>
        isObject(d) &&
        isWhole(d.dealNumber, 1, DEALS_PER_GAME) &&
        isSeat(d.dealer) &&
        isSeat(d.chooser) &&
        isContract(d.contract) &&
        isFour(d.scores, Number.isInteger) &&
        isFour(d.totals, Number.isInteger) &&
        isList(d.reset, isSeat),
    ) && history.length <= DEALS_PER_GAME,
    'history',
  );
  if (deal !== null) checkDeal(deal);
  const contract = isObject(deal) ? deal.contract : null;
  check(phase !== 'choosingContract' || (deal !== null && contract === null), 'phase for this deal');
  check(phase !== 'playing' || contract !== null, 'phase for this deal');
  return saved as unknown as GameState;
}
