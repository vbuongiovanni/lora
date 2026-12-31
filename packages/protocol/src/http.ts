// HTTP bodies (the Protocol table). The guest token goes in "Authorization: Bearer <token>" (TR16).
// Requests are strict; responses ignore unknown fields so that an older app keeps working.
import { z } from 'zod';
import { CODE_PATTERN, HTTP_ERRORS, LIMIT_RANGES } from './constants.ts';
import { seatSchema } from './view.ts';

/** Q2: 1 to 16 characters, without control or formatting characters. */
export const nameSchema = z
  .string()
  .max(64)
  .trim()
  .regex(/^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]{1,16}$/u);

export const languageSchema = z.enum(['sr-Latn', 'en']);
export const versionStringSchema = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/);
export const joinCodeSchema = z.string().regex(CODE_PATTERN);
export const gameIdSchema = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,64}$/);

const range = ({ min, max }: { min: number; max: number }) => z.int().min(min).max(max);

export const limitsSchema = z.object({
  turnSeconds: range(LIMIT_RANGES.turnSeconds),
  contractSeconds: range(LIMIT_RANGES.contractSeconds),
  takeoverSeconds: range(LIMIT_RANGES.takeoverSeconds),
});
export type Limits = z.infer<typeof limitsSchema>;

/** What a creator may set; anything left out keeps its default (create) or its value (configure). */
export const optionsInputSchema = z.strictObject({
  plusPenalty: z.boolean().optional(),
  minusBonus: z.boolean().optional(),
  kingLastTrick: z.boolean().optional(),
  ruleOf50: z.boolean().optional(),
});
export const limitsInputSchema = z.strictObject({
  turnSeconds: limitsSchema.shape.turnSeconds.optional(),
  contractSeconds: limitsSchema.shape.contractSeconds.optional(),
  takeoverSeconds: limitsSchema.shape.takeoverSeconds.optional(),
});

/** POST /v1/guests */
export const createGuestRequestSchema = z.strictObject({
  name: nameSchema,
  language: languageSchema.optional(),
});
export const createGuestResponseSchema = z.object({ token: tokenSchema });

/** POST /v1/games. A name, here or on join, replaces the guest's stored name (Q2). */
export const createGameRequestSchema = z.strictObject({
  name: nameSchema.optional(),
  options: optionsInputSchema.optional(),
  limits: limitsInputSchema.optional(),
});

/** POST /v1/games/join */
export const joinGameRequestSchema = z.strictObject({
  name: nameSchema.optional(),
  code: joinCodeSchema,
});

/** The answer to create and to join. */
export const gameEntryResponseSchema = z.object({
  gameId: gameIdSchema,
  code: joinCodeSchema,
  inviteUrl: z.string().max(512),
  seat: seatSchema,
  status: z.enum(['lobby', 'playing']),
});

/**
 * GET /v1/me/game. `left` means the guest left this game mid-way (Q7) and may return to it by
 * opening its socket or joining its code again.
 */
export const myGameResponseSchema = z.object({
  game: z
    .object({
      gameId: gameIdSchema,
      code: joinCodeSchema,
      seat: seatSchema,
      /** `finished` when there is no unfinished game: the last one, for its final screen (E4). */
      status: z.enum(['lobby', 'playing', 'finished']),
      left: z.boolean(),
    })
    .nullable(),
});

/** GET /v1/config (TR85) */
export const configResponseSchema = z.object({ minAppVersion: versionStringSchema });

/** GET /healthz */
export const healthResponseSchema = z.object({ ok: z.boolean() });

export const errorResponseSchema = z.object({
  error: z.enum(HTTP_ERRORS),
  /** With alreadyInGame: the game the guest is in. */
  gameId: gameIdSchema.optional(),
  /** With rateLimited. */
  retryAfterSeconds: z.int().min(1).optional(),
});

export type CreateGuestRequest = z.infer<typeof createGuestRequestSchema>;
export type CreateGuestResponse = z.infer<typeof createGuestResponseSchema>;
export type CreateGameRequest = z.infer<typeof createGameRequestSchema>;
export type JoinGameRequest = z.infer<typeof joinGameRequestSchema>;
export type GameEntryResponse = z.infer<typeof gameEntryResponseSchema>;
export type MyGameResponse = z.infer<typeof myGameResponseSchema>;
export type ConfigResponse = z.infer<typeof configResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
export type OptionsInput = z.infer<typeof optionsInputSchema>;
export type LimitsInput = z.infer<typeof limitsInputSchema>;
export type Language = z.infer<typeof languageSchema>;
