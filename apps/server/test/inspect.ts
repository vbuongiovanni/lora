// TR72: what a message may tell one seat. Checked against the server's own state at send time.
import type { ServerMessage } from '@lora/protocol';
import type { Seat } from '@lora/rules';
import type { GameRecord } from '../src/record.ts';
import { matchesSchema } from './helpers.ts';

const CARD_KEYS = new Set(['card', 'cards', 'hand', 'hands', 'deck']);

/** Every card named anywhere in the message. */
export function cardsIn(value: unknown, underCardKey = false, found: number[] = []): number[] {
  if (typeof value === 'number') {
    if (underCardKey) found.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) cardsIn(item, underCardKey, found);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      // `seat` inside a play or a list of plays is not a card.
      const cardKey = CARD_KEYS.has(key) || (underCardKey && key !== 'seat' && key !== 'winner');
      cardsIn(item, cardKey, found);
    }
  }
  return found;
}

/** Why this message tells `seat` too much, or null. */
export function leakIn(message: ServerMessage, seat: Seat, record: GameRecord): string | null {
  if (!matchesSchema(message)) return 'a field outside the protocol';
  const deal = record.game?.deal;
  const known = new Set<number>(deal?.hands[seat]);
  for (const play of deal?.trick ?? []) known.add(play.card);
  for (const trick of deal?.tricks ?? []) for (const play of trick.plays) known.add(play.card);
  for (const move of deal?.loraMoves ?? []) if (move.card !== null) known.add(move.card);
  const extra = cardsIn(message).filter((card) => !known.has(card));
  if (extra.length > 0) return `cards ${extra.join(',')} sent to seat ${seat}`;
  if (message.type === 'view' && message.view.seat !== seat) return `seat ${message.view.seat}'s view sent to ${seat}`;
  return null;
}
