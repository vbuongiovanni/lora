import type { RandomInt } from '@lora/rules';

/** A small fast generator (mulberry32) returning unsigned 32-bit integers. Not for dealing real games. */
export class Prng {
  private state: number;

  constructor(seed: number) {
    this.state = seed | 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
}

/** A reproducible `RandomInt`, for the command line, benchmarks and tests. */
export function seededRandom(seed: number): RandomInt {
  const prng = new Prng(seed);
  return (maxExclusive) => Math.floor((prng.next() / 0x100000000) * maxExclusive);
}
