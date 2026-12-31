// Lookup tables for 8-bit suit slices. A card set is a 32-bit mask: bit `suit * 8 + rank`.

export const POP = new Uint8Array(256);
/** Highest set bit, or -1 for an empty set. */
export const HIGH = new Int8Array(256);
/** Lowest set bit, or -1 for an empty set. */
export const LOW = new Int8Array(256);

for (let set = 0; set < 256; set++) {
  HIGH[set] = -1;
  LOW[set] = -1;
  for (let bit = 0; bit < 8; bit++) {
    if ((set & (1 << bit)) === 0) continue;
    POP[set]!++;
    HIGH[set] = bit;
    if (LOW[set] === -1) LOW[set] = bit;
  }
}

export const HEARTS = 0x00ff0000 | 0;
export const QUEENS = 0x20202020 | 0;
export const KING_OF_HEARTS_BIT = 1 << 22;
export const ACE_OF_HEARTS_BIT = 1 << 23;
export const ALL_CARDS = -1;

export function popCount(set: number): number {
  return POP[set & 255]! + POP[(set >>> 8) & 255]! + POP[(set >>> 16) & 255]! + POP[set >>> 24]!;
}

/** The index of the lowest card in a non-empty set. */
export function lowestCard(set: number): number {
  return 31 - Math.clz32(set & -set);
}

export function maskOf(cards: readonly number[]): number {
  let set = 0;
  for (const card of cards) set |= 1 << card;
  return set;
}
