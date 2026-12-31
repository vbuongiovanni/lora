// TR33: counters per guest and per address. Memory is bounded, and a key that has to wait is kept
// apart, so that trying many other keys cannot push it out.
import { prefixKeys } from './address.ts';

export interface Rate {
  limit: number;
  windowMs: number;
}

export interface Rates {
  /** Any request, per address. */
  requests: Rate;
  /** New guests, per address. */
  guests: Rate;
  /** New games, per guest and per address. */
  gamesPerGuest: Rate;
  gamesPerAddress: Rate;
  /** Join attempts that did not get a seat, per guest and per address. */
  wrongCodes: Rate;
  /** Wrong codes from everyone together. Reaching it is logged, and nothing is refused. */
  wrongCodesGlobal: Rate;
  /** Socket connections, per address. */
  connections: Rate;
  /** Messages per socket: a burst of `limit`, refilled over `windowMs`. */
  messages: Rate;
}

const MINUTE = 60_000;

// Phones often share an address, so the per-address limits leave room for several people.
export const DEFAULT_RATES: Rates = {
  requests: { limit: 300, windowMs: MINUTE },
  guests: { limit: 30, windowMs: 10 * MINUTE },
  gamesPerGuest: { limit: 10, windowMs: 10 * MINUTE },
  gamesPerAddress: { limit: 40, windowMs: 10 * MINUTE },
  wrongCodes: { limit: 10, windowMs: 10 * MINUTE },
  wrongCodesGlobal: { limit: 200, windowMs: 10 * MINUTE },
  connections: { limit: 120, windowMs: MINUTE },
  messages: { limit: 30, windowMs: 3000 },
};

/** At most `limit` hits per key in a window that starts at the key's first hit. */
export class RateLimiter {
  /** Keys still under the limit, the one used longest ago first. */
  private readonly counting = new Map<string, { start: number; count: number }>();
  /** Keys that reached it, with when they may go on. */
  private readonly waiting = new Map<string, number>();
  private readonly rate: Rate;
  private readonly now: () => number;
  private readonly maxKeys: number;

  constructor(rate: Rate, now: () => number, maxKeys = 10_000) {
    this.rate = rate;
    this.now = now;
    this.maxKeys = maxKeys;
  }

  get size(): number {
    return this.counting.size + this.waiting.size;
  }

  /** 0 if the key may go on, otherwise how long it must wait. */
  retryAfterMs(key: string): number {
    const until = this.waiting.get(key);
    if (until === undefined) return 0;
    if (until > this.now()) return until - this.now();
    this.waiting.delete(key);
    return 0;
  }

  record(key: string): void {
    if (this.retryAfterMs(key) > 0) return;
    const now = this.now();
    let entry = this.counting.get(key);
    if (!entry || now - entry.start >= this.rate.windowMs) entry = { start: now, count: 0 };
    entry.count += 1;
    this.counting.delete(key);
    if (entry.count >= this.rate.limit) this.put(this.waiting, key, entry.start + this.rate.windowMs);
    else this.put(this.counting, key, entry);
  }

  // Filling `waiting` takes `limit` hits for every key, so it is not cheap to push one out.
  private put<V>(map: Map<string, V>, key: string, value: V): void {
    map.set(key, value);
    if (map.size > this.maxKeys) map.delete(map.keys().next().value as string);
  }

  /** Counts a hit unless the key has to wait. */
  take(key: string): number {
    const wait = this.retryAfterMs(key);
    if (wait === 0) this.record(key);
    return wait;
  }
}

/** How much more an IPv6 /56 or /48 may do than one /64. */
const FACTOR_56 = 4;
const FACTOR_48 = 10;

/** Counts an address and, for IPv6, the blocks around it, which one user can hold many of. */
export class AddressLimiter {
  private readonly own: RateLimiter;
  private readonly per56: RateLimiter;
  private readonly per48: RateLimiter;

  constructor(rate: Rate, now: () => number) {
    this.own = new RateLimiter(rate, now);
    this.per56 = new RateLimiter({ ...rate, limit: rate.limit * FACTOR_56 }, now);
    this.per48 = new RateLimiter({ ...rate, limit: rate.limit * FACTOR_48 }, now);
  }

  retryAfterMs(address: string): number {
    const wider = prefixKeys(address);
    return Math.max(
      this.own.retryAfterMs(address),
      wider ? this.per56.retryAfterMs(wider.per56) : 0,
      wider ? this.per48.retryAfterMs(wider.per48) : 0,
    );
  }

  record(address: string): void {
    this.own.record(address);
    const wider = prefixKeys(address);
    if (!wider) return;
    this.per56.record(wider.per56);
    this.per48.record(wider.per48);
  }

  take(address: string): number {
    const wait = this.retryAfterMs(address);
    if (wait === 0) this.record(address);
    return wait;
  }
}

/** A token bucket for one socket's messages. */
export function messageBucket(rate: Rate, now: () => number): () => boolean {
  let tokens = rate.limit;
  let last = now();
  return () => {
    const at = now();
    tokens = Math.min(rate.limit, tokens + ((at - last) * rate.limit) / rate.windowMs);
    last = at;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}
