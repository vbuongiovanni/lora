// Messages on WSS /v1/games/{id}/socket (TR12). The first message must be `auth` (TR16).
import { z } from 'zod';
import { REJECT_CODES } from './constants.ts';
import {
  gameIdSchema,
  joinCodeSchema,
  limitsInputSchema,
  limitsSchema,
  optionsInputSchema,
  tokenSchema,
  versionStringSchema,
} from './http.ts';
import {
  cardSchema,
  contractSchema,
  gameEventSchema,
  optionsSchema,
  seatSchema,
  seatViewSchema,
} from './view.ts';

/** TR13: chosen by the app, unique for each move (a UUID fits). */
export const moveIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const versionSchema = z.int().min(0);

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('auth'), token: tokenSchema, appVersion: versionStringSchema }),
  z.strictObject({ type: z.literal('start') }),
  /** O7: the creator changes options or limits before the start. */
  z.strictObject({
    type: z.literal('configure'),
    options: optionsInputSchema.optional(),
    limits: limitsInputSchema.optional(),
  }),
  z.strictObject({
    type: z.literal('chooseContract'),
    moveId: moveIdSchema,
    version: versionSchema,
    contract: contractSchema,
  }),
  z.strictObject({
    type: z.literal('playCard'),
    moveId: moveIdSchema,
    version: versionSchema,
    card: cardSchema,
  }),
  z.strictObject({ type: z.literal('leave') }),
  z.strictObject({ type: z.literal('ping') }),
]);

export const seatInfoSchema = z.object({
  kind: z.enum(['person', 'computer']),
  /** Null for a computer player; the app labels it (B3). */
  name: z.string().max(64).nullable(),
  connected: z.boolean(),
  /** A computer is playing this person's seat (N9, Q7). */
  takenOver: z.boolean(),
});

/** Everyone in the lobby, then the seats the computer will play (N16). Seat 0 is the creator. */
export const lobbyMessageSchema = z.object({
  type: z.literal('lobby'),
  gameId: gameIdSchema,
  version: versionSchema,
  code: joinCodeSchema,
  inviteUrl: z.string().max(512),
  you: seatSchema,
  seats: z.array(seatInfoSchema).length(4),
  options: optionsSchema,
  limits: limitsSchema,
});

/** A complete picture for one seat (TR14). */
export const viewMessageSchema = z.object({
  type: z.literal('view'),
  gameId: gameIdSchema,
  version: versionSchema,
  view: seatViewSchema,
  seats: z.array(seatInfoSchema).length(4),
  limits: limitsSchema,
  /** TR15: time left for the person who has to act, as a duration. Null when nobody's clock runs. */
  timeLeftMs: z.int().min(0).nullable(),
  /** What happened since the previous version; empty after a reconnect. */
  events: z.array(gameEventSchema).max(16),
  /** Set on the view that answers your move, also when the move was sent again (TR13). */
  ack: moveIdSchema.optional(),
});

/** A refused message. When it concerns a game, the current lobby or view follows. */
export const rejectedMessageSchema = z.object({
  type: z.literal('rejected'),
  code: z.enum(REJECT_CODES),
  /** With illegalCard (A11). */
  reason: z.enum(['mustFollowSuit', 'columnNeedsStartRank', 'notNextInColumn']).optional(),
  moveId: moveIdSchema.optional(),
});

export const serverMessageSchema = z.discriminatedUnion('type', [
  lobbyMessageSchema,
  viewMessageSchema,
  rejectedMessageSchema,
  z.object({ type: z.literal('closing') }),
  z.object({ type: z.literal('pong') }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;
export type LobbyMessage = z.infer<typeof lobbyMessageSchema>;
export type ViewMessage = z.infer<typeof viewMessageSchema>;
export type RejectedMessage = z.infer<typeof rejectedMessageSchema>;
export type SeatInfo = z.infer<typeof seatInfoSchema>;
