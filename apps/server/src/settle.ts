// The timers (N7-N9, N17, N18, Q1, Q7, TR25, TR30). After any change, `settle` works out which
// clocks should exist and whether they run. Nothing here touches the network, storage or real time.
import { legalMoves, viewFor, type RandomInt, type Seat } from '@lora/rules';
import type { GameRecord, Step, Timer } from './record.ts';

export interface Timing {
  /** Readable pause after a trick. It comes on top of the next clock, so nobody pays for it. */
  trickPauseMs: number;
  /** Pause between the last card of a deal and the next deal. */
  dealPauseMs: number;
  /** Pause before the server passes for a player who cannot play (TR12, L7). */
  passPauseMs: number;
  /** TR39, B4: the visible delay before a computer's move. */
  botMinMs: number;
  botMaxMs: number;
  /** TR30: the least time a person gets on return and after a restart. */
  minReturnMs: number;
  /**
   * How long after a person's deadline the computer's move is shown. Longer than a usual search,
   * so that the time taken says nothing about how many cards could be played.
   */
  timeoutReleaseMs: number;
}

export const DEFAULT_TIMING: Timing = {
  trickPauseMs: 1500,
  dealPauseMs: 5000,
  passPauseMs: 1200,
  botMinMs: 1000,
  botMaxMs: 3000,
  minReturnMs: 10_000,
  timeoutReleaseMs: 300,
};

export const freeze = (timer: Timer, now: number): Timer =>
  'at' in timer ? { left: Math.max(0, timer.at - now) } : timer;
export const thaw = (timer: Timer, now: number): Timer => ('left' in timer ? { at: now + timer.left } : timer);
export const isDue = (timer: Timer, now: number): boolean => 'at' in timer && timer.at <= now;
const atLeast = (timer: Timer, now: number, ms: number): Timer =>
  'at' in timer ? { at: Math.max(timer.at, now + ms) } : { left: Math.max(timer.left, ms) };

function wanted(record: GameRecord): Pick<Step, 'kind' | 'seat'> | null {
  const { game } = record;
  if (game === null || game.phase === 'gameOver') return null;
  if (game.phase === 'awaitingDeal' || game.deal === null) return { kind: 'deal', seat: null };
  const seat = game.phase === 'choosingContract' ? game.deal.chooser : game.deal.turn;
  if (game.phase === 'playing') {
    const moves = legalMoves(viewFor(game, seat));
    if (moves.yourTurn && moves.mustPass) return { kind: 'pass', seat };
  }
  const member = record.seats[seat];
  return { kind: member?.kind === 'person' && !member.takenOver ? 'person' : 'bot', seat };
}

/** The full length of a person's clock for the current turn (N7, N17). */
export function personLimitMs(record: GameRecord): number {
  const { turnSeconds, contractSeconds } = record.limits;
  return (record.game?.phase === 'choosingContract' ? contractSeconds : turnSeconds) * 1000;
}

/**
 * Updates `record` in place. `leadMs` is a pause that delays a clock started by this change, so
 * the player is not charged for it.
 */
export function settle(
  record: GameRecord,
  isPresent: (guestId: string) => boolean,
  now: number,
  timing: Timing,
  leadMs: number,
  randomInt: RandomInt,
): void {
  if (record.status !== 'playing') {
    record.step = null;
    record.paused = false;
    for (const member of record.seats) if (member.kind === 'person') member.takeover = null;
    return;
  }

  const wasPaused = record.paused;
  const paused = !record.seats.some((member) => member.kind === 'person' && isPresent(member.guestId));
  for (const member of record.seats) {
    if (member.kind !== 'person') continue;
    if (isPresent(member.guestId)) {
      // N9: the person gets the seat back.
      member.takenOver = false;
      member.left = false;
      member.takeover = null;
    } else if (member.left) {
      member.takenOver = true;
      member.takeover = null;
    } else if (!member.takenOver && member.takeover === null && !paused) {
      member.takeover = { at: now + record.limits.takeoverSeconds * 1000 };
    }
  }

  const want = wanted(record);
  const botDelay = () => timing.botMinMs + randomInt(timing.botMaxMs - timing.botMinMs + 1);
  if (want === null) {
    record.step = null;
  } else if (record.step === null || record.step.turnVersion !== record.turnVersion) {
    const duration = {
      deal: () => timing.dealPauseMs,
      pass: () => timing.passPauseMs,
      bot: botDelay,
      person: () => personLimitMs(record),
    }[want.kind]();
    const timer = { at: now + leadMs + duration };
    record.step = { ...want, turnVersion: record.turnVersion, timer, handovers: 0, personLeftMs: null, topUps: 0 };
  } else if (record.step.kind !== want.kind) {
    // The same turn changed hands: taken over, left, or returned.
    const step = { ...record.step, ...want };
    if (want.kind === 'person') {
      // TR30: back with the time they had, and at least the minimum. The minimum is not given again
      // after a second handover, or a client quick enough to beat the computer could stall the game.
      const least = step.handovers > 1 ? 0 : timing.minReturnMs;
      step.timer = { at: now + Math.max(step.personLeftMs ?? 0, least) };
      step.personLeftMs = null;
    } else {
      step.personLeftMs = (freeze(step.timer, now) as { left: number }).left;
      step.handovers += 1;
      // From the second time on there is no delay, so leaving and returning cannot stall a game.
      step.timer = { at: now + (step.handovers > 1 ? 0 : botDelay()) };
    }
    record.step = step;
  }

  record.paused = paused;
  if (record.step !== null) {
    record.step.timer = paused ? freeze(record.step.timer, now) : thaw(record.step.timer, now);
    // TR30, TR40: after a pause or a restart a turn has at least 10 seconds.
    if (wasPaused && !paused && record.step.kind === 'person') {
      record.step.timer = atLeast(record.step.timer, now, timing.minReturnMs);
    }
  }
  for (const member of record.seats) {
    if (member.kind !== 'person' || member.takeover === null) continue;
    member.takeover = paused ? freeze(member.takeover, now) : thaw(member.takeover, now);
  }
}

/** Enough for a poor connection, but dropping it over and over cannot hold up the others. */
const MAX_TOP_UPS = 3;

/** A person reconnected while their own clock runs: at least 10 seconds, a few times per turn (TR30). */
export function graceOnReturn(record: GameRecord, seat: Seat, now: number, timing: Timing): void {
  const { step } = record;
  if (step?.kind !== 'person' || step.seat !== seat || !('at' in step.timer)) return;
  if (step.timer.at - now >= timing.minReturnMs || step.topUps >= MAX_TOP_UPS) return;
  step.timer = { at: now + timing.minReturnMs };
  step.topUps += 1;
}

/** TR15: how long the person who has to act still has, pauses not counted. */
export function timeLeftMs(record: GameRecord, now: number): number | null {
  const { step } = record;
  if (step?.kind !== 'person') return null;
  const left = 'at' in step.timer ? step.timer.at - now : step.timer.left;
  return Math.round(Math.min(Math.max(0, left), personLimitMs(record)));
}
