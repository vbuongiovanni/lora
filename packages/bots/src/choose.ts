// The computer player (TR36): deal the unseen cards many times, play each deal out with the quick
// strategy, and take the move with the lowest average deal score for this seat (B7, B9, B11).
import type { Card, Contract, RandomInt } from '@lora/rules';
import { ALL_CARDS, lowestCard, maskOf } from './bits.ts';
import { contractIndex, KUPE, Sim } from './engine.ts';
import { loadPosition } from './knowledge.ts';
import { policyCard } from './policy.ts';
import { Prng } from './random.ts';
import { Sampler } from './sampler.ts';
import type { BotConfig, ContractInput, PlayInput } from './types.ts';

export const DEFAULT_CONFIG: BotConfig = Object.freeze({ samples: 500, contractSamples: 500 });

// Scratch space, reused between calls so the search allocates almost nothing. Calls never overlap.
const root = new Sim();
const trial = new Sim();
const sampler = new Sampler();
const dealt = new Int32Array(3);
const handSizes = new Uint8Array(4);

/** Plays `sim` to the end with every seat on the quick strategy. */
export function playOut(sim: Sim, shooter: number): void {
  while (!sim.over) {
    const legal = sim.legal();
    if (legal === 0) sim.pass();
    else sim.play(policyCard(sim, legal, shooter));
  }
}

function checkSamples(samples: number): number {
  if (!Number.isInteger(samples) || samples < 1) throw new RangeError(`samples must be 1 or more, got ${samples}`);
  return samples;
}

/** B12: the lowest total wins, and equal totals are picked between at random. */
function lowestAtRandom(totals: readonly number[], random: RandomInt): number {
  let lowest = Infinity;
  let ties: number[] = [];
  for (let i = 0; i < totals.length; i++) {
    const total = totals[i]!;
    if (total < lowest) {
      lowest = total;
      ties = [i];
    } else if (total === lowest) {
      ties.push(i);
    }
  }
  return ties.length === 1 ? ties[0]! : ties[random(ties.length)]!;
}

/**
 * Total deal score of each candidate card over the same random deals, played from `root`. In Kupe
 * each card is also tried with this seat going for all eight hearts, and the better plan counts.
 */
function scoreCards(
  candidates: readonly Card[],
  seat: number,
  excluded: readonly number[],
  unseen: number,
  samples: number,
  prng: Prng,
): number[] {
  const opponents = [(seat + 1) & 3, (seat + 2) & 3, (seat + 3) & 3];
  sampler.prepare(
    unseen,
    opponents.map((other) => handSizes[other]!),
    opponents.map((other) => excluded[other]!),
  );
  const canShoot =
    root.contract === KUPE && opponents.every((other) => root.hearts[other] === 0);
  const avoiding = new Array<number>(candidates.length).fill(0);
  const shooting = canShoot ? new Array<number>(candidates.length).fill(0) : null;

  for (let sample = 0; sample < samples; sample++) {
    sampler.draw(prng, dealt);
    for (let i = 0; i < 3; i++) root.hands[opponents[i]!] = dealt[i]!;
    for (let c = 0; c < candidates.length; c++) {
      trial.copyFrom(root);
      trial.play(candidates[c]!);
      playOut(trial, -1);
      avoiding[c]! += trial.score(seat);
      if (shooting !== null) {
        trial.copyFrom(root);
        trial.play(candidates[c]!);
        playOut(trial, seat);
        shooting[c]! += trial.score(seat);
      }
    }
  }
  return shooting === null ? avoiding : avoiding.map((total, c) => Math.min(total, shooting[c]!));
}

/** The card to play, one of the legal ones. Throws when the seat must pass or it is not its turn. */
export function chooseCard(input: PlayInput, random: RandomInt, config: Partial<BotConfig> = {}): Card {
  const samples = checkSamples(config.samples ?? DEFAULT_CONFIG.samples);
  const { unseen, excluded } = loadPosition(root, input);
  const legal = root.legal();
  if (legal === 0) throw new RangeError('there is no card to play: this seat must pass');
  if ((legal & (legal - 1)) === 0) return lowestCard(legal);

  const candidates: Card[] = [];
  for (let rest = legal; rest !== 0; rest &= rest - 1) candidates.push(lowestCard(rest));
  handSizes.set(input.handSizes);
  const prng = new Prng(random(0x100000000));
  const totals = scoreCards(candidates, input.seat, Array.from(excluded), unseen, samples, prng);
  return candidates[lowestAtRandom(totals, random)]!;
}

/**
 * The unused contract with the lowest expected deal score for this hand (B11). This seat leads, so
 * each contract is worth what its best first card is worth.
 */
export function chooseContract(input: ContractInput, random: RandomInt, config: Partial<BotConfig> = {}): Contract {
  const samples = checkSamples(config.contractSamples ?? DEFAULT_CONFIG.contractSamples);
  const { available, seat } = input;
  if (available.length === 0) throw new RangeError('there is no contract left to choose');
  if (available.length === 1) return available[0]!;

  const hand = maskOf(input.hand);
  const cards = [...input.hand];
  const unseen = ALL_CARDS & ~hand;
  const prng = new Prng(random(0x100000000));
  // Every contract is tried on the same deals.
  const seed = prng.next();
  handSizes.fill(8);
  const nothing = [0, 0, 0, 0];
  const totals = available.map((contract) => {
    root.reset(contractIndex(contract), input.options, seat);
    root.hands[seat] = hand;
    return Math.min(...scoreCards(cards, seat, nothing, unseen, samples, new Prng(seed)));
  });
  return available[lowestAtRandom(totals, random)]!;
}
