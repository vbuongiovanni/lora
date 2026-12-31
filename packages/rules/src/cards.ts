// A card is an integer 0-31: suit * 8 + rank. Cheap to copy and compare in playouts.
export type Card = number;
export type Suit = 0 | 1 | 2 | 3;
/** 0 is the 7 and 7 is the Ace, so a higher number is a higher card (S3). */
export type Rank = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const SUIT = { clubs: 0, diamonds: 1, hearts: 2, spades: 3 } as const;
export const RANK = {
  seven: 0,
  eight: 1,
  nine: 2,
  ten: 3,
  jack: 4,
  queen: 5,
  king: 6,
  ace: 7,
} as const;

export const DECK_SIZE = 32;
export const HAND_SIZE = 8;

export function makeCard(suit: Suit, rank: Rank): Card {
  return suit * 8 + rank;
}

export function suitOf(card: Card): Suit {
  return (card >> 3) as Suit;
}

export function rankOf(card: Card): Rank {
  return (card & 7) as Rank;
}

export const KING_OF_HEARTS: Card = makeCard(SUIT.hearts, RANK.king);

/** The 32 cards in order (S2). */
export function newDeck(): Card[] {
  return Array.from({ length: DECK_SIZE }, (_, card) => card);
}

/** True only for exactly the 32 unique cards, in any order. */
export function isValidDeck(deck: readonly unknown[]): boolean {
  if (!Array.isArray(deck) || deck.length !== DECK_SIZE) return false;
  const seen = new Set<unknown>();
  for (const card of deck) {
    if (!Number.isInteger(card) || (card as number) < 0 || (card as number) >= DECK_SIZE) return false;
    seen.add(card);
  }
  return seen.size === DECK_SIZE;
}

/** Returns an integer in [0, maxExclusive). The caller supplies the randomness (TR23). */
export type RandomInt = (maxExclusive: number) => number;

/** Fisher-Yates shuffle of a copy. */
export function shuffle<T>(items: readonly T[], randomInt: RandomInt): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    if (!Number.isInteger(j) || j < 0 || j > i) {
      throw new RangeError(`randomInt(${i + 1}) returned ${j}`);
    }
    const held = result[i] as T;
    result[i] = result[j] as T;
    result[j] = held;
  }
  return result;
}

export function shuffledDeck(randomInt: RandomInt): Card[] {
  return shuffle(newDeck(), randomInt);
}
