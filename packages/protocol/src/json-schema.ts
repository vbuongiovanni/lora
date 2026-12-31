// The schemas published as JSON Schema, so a backend or app in another language can use them (TR11).
import { z } from 'zod';
import * as http from './http.ts';
import { clientMessageSchema, serverMessageSchema } from './socket.ts';

export function jsonSchema(): { $schema: string; $defs: Record<string, unknown> } {
  const schemas = {
    createGuestRequest: http.createGuestRequestSchema,
    createGuestResponse: http.createGuestResponseSchema,
    createGameRequest: http.createGameRequestSchema,
    joinGameRequest: http.joinGameRequestSchema,
    gameEntryResponse: http.gameEntryResponseSchema,
    myGameResponse: http.myGameResponseSchema,
    configResponse: http.configResponseSchema,
    healthResponse: http.healthResponseSchema,
    errorResponse: http.errorResponseSchema,
    clientMessage: clientMessageSchema,
    serverMessage: serverMessageSchema,
  };
  const $defs = Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => {
      // "input" keeps server messages open to new fields, as the parsers are.
      const { $schema: _, ...body } = z.toJSONSchema(schema, { io: 'input' });
      return [name, body];
    }),
  );
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', $defs };
}
