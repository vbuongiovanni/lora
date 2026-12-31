import { readdirSync, readFileSync } from 'node:fs';
import type { GameEvent, Options, SeatView } from '@lora/rules';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import {
  clientMessageSchema,
  gameEventSchema,
  jsonSchema,
  nameSchema,
  optionsSchema,
  seatViewSchema,
} from '../src/index.ts';

type Mutable<T> = T extends object ? { -readonly [K in keyof T]: Mutable<T[K]> } : T;

describe('protocol', () => {
  it('matches the rules types (checked by tsc)', () => {
    expectTypeOf<z.infer<typeof seatViewSchema>>().toExtend<SeatView>();
    expectTypeOf<Mutable<SeatView>>().toExtend<z.infer<typeof seatViewSchema>>();
    expectTypeOf<z.infer<typeof optionsSchema>>().toExtend<Options>();
    expectTypeOf<z.infer<typeof gameEventSchema>>().toExtend<GameEvent>();
    expectTypeOf<Mutable<GameEvent>>().toExtend<z.infer<typeof gameEventSchema>>();
  });

  it('refuses unknown fields, wrong types and bad sizes from the app (TR10)', () => {
    const play = { type: 'playCard', moveId: 'abcdefgh', version: 1, card: 3 };
    expect(clientMessageSchema.safeParse(play).success).toBe(true);
    for (const bad of [
      { ...play, card: 32 },
      { ...play, seat: 2 },
      { ...play, moveId: 'x'.repeat(65) },
      { ...play, version: -1 },
      { type: 'pass' },
      null,
    ]) {
      expect(clientMessageSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('accepts names of 1 to 16 characters without control characters (Q2)', () => {
    expect(nameSchema.parse('  Đorđe  ')).toBe('Đorđe');
    expect(nameSchema.safeParse('a'.repeat(16)).success).toBe(true);
    for (const bad of ['', '   ', 'a'.repeat(17), 'a\nb', 'a\u202eb']) {
      expect(nameSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('exports JSON Schema (TR11)', () => {
    const { $defs } = jsonSchema();
    expect(Object.keys($defs)).toContain('serverMessage');
    expect(JSON.stringify($defs.clientMessage)).toContain('"playCard"');
  });

  it('uses no Node API, so React Native can import it', () => {
    const src = new URL('../src/', import.meta.url);
    for (const file of readdirSync(src)) {
      expect(readFileSync(new URL(file, src), 'utf8')).not.toMatch(/from 'node:|\bprocess\.|\bBuffer\b|\brequire\(/);
    }
  });
});
