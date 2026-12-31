// Guests are anonymous (TR31). Only a hash of the token is stored.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Language } from '@lora/protocol';
import { DAY_MS } from './record.ts';
import type { Guest, Storage } from './storage.ts';

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function newGuest(storage: Storage, name: string, language: Language, now: number): string {
  const token = randomBytes(32).toString('base64url');
  storage.createGuest({ id: randomUUID(), name, language, usedAt: now }, hashToken(token));
  return token;
}

/** The guest holding this token, noting that it was used (at most once a day). */
export function guestFor(storage: Storage, token: string, now: number): Guest | undefined {
  const guest = storage.findGuest(hashToken(token));
  if (guest && now - guest.usedAt > DAY_MS) {
    guest.usedAt = now;
    storage.updateGuest(guest);
  }
  return guest;
}

/** Whether `version` is older than `minimum`, both "major.minor.patch". */
export function isOlder(version: string, minimum: string): boolean {
  const left = version.split('.').map(Number);
  const right = minimum.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return (left[i] ?? 0) < (right[i] ?? 0);
  }
  return false;
}
