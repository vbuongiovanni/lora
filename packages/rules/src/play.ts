// Legal moves and trick logic. These run inside computer playouts, so keep them cheap.
import { rankOf, RANK, SUIT, suitOf, type Card, type Rank, type Suit } from './cards.ts';
import type { Columns, Contract, IllegalReason, Table, Trick } from './types.ts';

/** Index of the winning card: the highest of the suit led (T5). cards[0] led. */
export function trickWinnerIndex(cards: readonly Card[]): number {
  let best = 0;
  let bestCard = cards[0] as Card;
  for (let i = 1; i < cards.length; i++) {
    const card = cards[i] as Card;
    // Same suit and higher rank is a higher number within the same block of eight.
    if (card >> 3 === bestCard >> 3 && card > bestCard) {
      best = i;
      bestCard = card;
    }
  }
  return best;
}

/** T1-T4: follow the suit led if possible, otherwise anything. ledSuit is null when leading. */
export function legalTrickCards(hand: readonly Card[], ledSuit: Suit | null): Card[] {
  if (ledSuit === null) return hand.slice();
  const following: Card[] = [];
  for (const card of hand) {
    if (card >> 3 === ledSuit) following.push(card);
  }
  return following.length > 0 ? following : hand.slice();
}

/** L1-L4: a column of n cards takes only the rank n steps above the starting rank, wrapping A to 7. */
export function isLoraPlayable(card: Card, startRank: Rank | null, columns: Columns): boolean {
  if (startRank === null) return true;
  const placed = columns[suitOf(card)];
  return placed < 8 && rankOf(card) === ((startRank + placed) & 7);
}

export function legalLoraCards(hand: readonly Card[], startRank: Rank | null, columns: Columns): Card[] {
  const legal: Card[] = [];
  for (const card of hand) {
    if (isLoraPlayable(card, startRank, columns)) legal.push(card);
  }
  return legal;
}

/** Null when the card, which must be in hand, may be played now. */
export function illegalCardReason(table: Table, hand: readonly Card[], card: Card): IllegalReason | null {
  if (table.contract === 'lora') {
    if (isLoraPlayable(card, table.startRank, table.columns)) return null;
    return table.columns[suitOf(card)] === 0 ? 'columnNeedsStartRank' : 'notNextInColumn';
  }
  const led = table.trick[0];
  if (led === undefined) return null;
  const ledSuit = suitOf(led.card);
  if (suitOf(card) === ledSuit) return null;
  return hand.some((held) => suitOf(held) === ledSuit) ? 'mustFollowSuit' : null;
}

/** T7, T8: whether a trick contract has finished after these completed tricks. */
export function isTrickDealOver(contract: Contract, tricks: readonly Trick[]): boolean {
  if (tricks.length === 8) return true;
  if (contract !== 'kupe' && contract !== 'dame') return false;
  let taken = 0;
  for (const trick of tricks) {
    for (const { card } of trick.plays) {
      if (contract === 'kupe' ? suitOf(card) === SUIT.hearts : rankOf(card) === RANK.queen) taken++;
    }
  }
  return taken === (contract === 'kupe' ? 8 : 4);
}
