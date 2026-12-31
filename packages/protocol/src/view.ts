// Schemas for what the rules package shows one seat (TR4, TR14). test/protocol.test.ts checks at
// compile time that they match the rules types.
import { CONTRACTS, DEALS_PER_GAME, SCHEMA_VERSION } from '@lora/rules';
import { z } from 'zod';

export const seatSchema = z.literal([0, 1, 2, 3]);
/** suit * 8 + rank, as in packages/rules. */
export const cardSchema = z.int().min(0).max(31);
export const contractSchema = z.enum(CONTRACTS);

const rankSchema = z.literal([0, 1, 2, 3, 4, 5, 6, 7]);
const perSeat = <T extends z.ZodType>(item: T) => z.tuple([item, item, item, item]);
const scores = perSeat(z.int());

export const optionsSchema = z.object({
  plusPenalty: z.boolean(),
  minusBonus: z.boolean(),
  kingLastTrick: z.boolean(),
  ruleOf50: z.boolean(),
});

const cardPlaySchema = z.object({ seat: seatSchema, card: cardSchema });
const plays = z.array(cardPlaySchema).max(4);
const trickSchema = z.object({ plays, winner: seatSchema });
const loraMoveSchema = z.object({ seat: seatSchema, card: cardSchema.nullable() });

const dealSummarySchema = z.object({
  dealNumber: z.int().min(1).max(DEALS_PER_GAME),
  dealer: seatSchema,
  chooser: seatSchema,
  contract: contractSchema,
  scores,
  totals: scores,
  reset: z.array(seatSchema).max(4),
});

const dealViewSchema = z.object({
  dealer: seatSchema,
  chooser: seatSchema,
  turn: seatSchema,
  contract: contractSchema.nullable(),
  hand: z.array(cardSchema).max(8),
  handSizes: perSeat(z.int().min(0).max(8)),
  trick: plays,
  tricks: z.array(trickSchema).max(8),
  // Eight turns per seat at least, plus passes.
  loraMoves: z.array(loraMoveSchema).max(256),
  startRank: rankSchema.nullable(),
  columns: perSeat(z.int().min(0).max(8)),
  points: scores,
});

export const seatViewSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  seat: seatSchema,
  options: optionsSchema,
  phase: z.enum(['awaitingDeal', 'choosingContract', 'playing', 'gameOver']),
  dealer: seatSchema,
  totals: scores,
  contractsLeft: perSeat(z.array(contractSchema).max(CONTRACTS.length)),
  history: z.array(dealSummarySchema).max(DEALS_PER_GAME),
  deal: dealViewSchema.nullable(),
});

/** What just happened, for animation (TR14). Public information only (A8). */
export const gameEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('dealStarted'),
    dealNumber: z.int().min(1).max(DEALS_PER_GAME),
    dealer: seatSchema,
    chooser: seatSchema,
  }),
  z.object({
    type: z.literal('contractChosen'),
    seat: seatSchema,
    contract: contractSchema,
    automatic: z.boolean(),
  }),
  z.object({ type: z.literal('cardPlayed'), seat: seatSchema, card: cardSchema }),
  z.object({ type: z.literal('passed'), seat: seatSchema }),
  z.object({ type: z.literal('trickWon'), winner: seatSchema, plays }),
  z.object({ type: z.literal('dealEnded'), summary: dealSummarySchema }),
  z.object({ type: z.literal('gameEnded'), totals: scores, winners: z.array(seatSchema).max(4) }),
]);
