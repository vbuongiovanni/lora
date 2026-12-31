// Strength and speed of the computer player. Not part of the normal test run (TR73).
//
//   node packages/bots/bench/run.ts b5 | b13 | quick  [--games 1000] [--workers 12] [--seed 1]
//   node packages/bots/bench/run.ts timing            [--games 8]    (one thread, nothing else running)
//   node packages/bots/bench/run.ts table             [--games 2000] [--counts 5,20,50,100,200,500,1000]
//
// Every mode takes --samples and --contract-samples.
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { legalMoves, viewFor } from '@lora/rules';
import { DEFAULT_CONFIG, type BotConfig } from '../src/index.ts';
import { playGame } from './game.ts';
import type { MatchSpec } from './match.ts';
import { botPlayer, type PlayerKind } from './players.ts';

const MAX_WORKERS = 12;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    games: { type: 'string' },
    workers: { type: 'string' },
    seed: { type: 'string', default: '1' },
    samples: { type: 'string' },
    'contract-samples': { type: 'string' },
    counts: { type: 'string', default: '5,20,50,100,200,500,1000' },
  },
});
const mode = positionals[0];
const seed = Number(values.seed);
const workers = Math.max(1, Math.min(MAX_WORKERS, Number(values.workers ?? MAX_WORKERS), availableParallelism()));
const config: BotConfig = {
  samples: Number(values.samples ?? DEFAULT_CONFIG.samples),
  contractSamples: Number(values['contract-samples'] ?? DEFAULT_CONFIG.contractSamples),
};

async function runGames(spec: MatchSpec, games: number): Promise<number[][]> {
  const results = new Array<number[]>(games);
  const count = Math.min(workers, games);
  await Promise.all(
    Array.from({ length: count }, (_, first) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), {
        workerData: { spec, first, step: count, games },
      });
      worker.on('message', ({ index, totals }: { index: number; totals: number[] }) => {
        results[index] = totals;
      });
      return new Promise<void>((resolve, reject) => {
        worker.on('error', reject);
        worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited with ${code}`))));
      });
    }),
  );
  return results;
}

/** Mean and its standard error. */
function stat(xs: readonly number[]): { mean: number; se: number } {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, xs.length - 1);
  return { mean, se: Math.sqrt(variance / xs.length) };
}

const show = (xs: readonly number[]): string => {
  const { mean, se } = stat(xs);
  return `${mean.toFixed(2)} ± ${se.toFixed(2)}`;
};

async function match(opponent: PlayerKind, games: number): Promise<void> {
  const started = performance.now();
  const results = await runGames({ opponent, seed, config }, games);
  const bot = results.map((r) => r[0]!);
  const others = [1, 2, 3].map((i) => results.map((r) => r[i]!));
  console.log(`computer player against three ${opponent} players: ${games} games, seed ${seed}`);
  console.log(`samples ${config.samples}, contract samples ${config.contractSamples}, ${workers} workers`);
  console.log(`  computer player           ${show(bot)}`);
  ['left of it', 'across from it', 'right of it'].forEach((where, i) =>
    console.log(`  ${opponent} ${where.padEnd(24 - opponent.length)} ${show(others[i]!)}`),
  );
  console.log(`  ${opponent}, average of three   ${show(results.map((r) => (r[1]! + r[2]! + r[3]!) / 3))}`);
  console.log(`  difference per game       ${show(results.map((r) => r[0]! - (r[1]! + r[2]! + r[3]!) / 3))}`);
  const lowest = others.every((other) => stat(bot).mean < stat(other).mean);
  console.log(`  computer player has the lowest average: ${lowest ? 'PASS' : 'FAIL'}`);
  if (!lowest) process.exitCode = 1; // so a scheduled run fails visibly (TR73)
  console.log(`  took ${((performance.now() - started) / 1000).toFixed(1)} s`);
}

interface Times {
  readonly card: number[];
  /** Card choices with more than one legal card, the only ones that search. */
  readonly searched: number[];
  readonly contract: number[];
}

/** CPU milliseconds of every choice in games between four computer players, on this thread alone. */
function measure(games: number, settings: BotConfig): Times {
  const times: Times = { card: [], searched: [], contract: [] };
  const bot = botPlayer(settings);
  for (let game = 0; game < games; game++) {
    playGame({
      players: [bot, bot, bot, bot],
      firstDealer: 0,
      seed: seed * 7 + game,
      around(seat, kind, state, choose) {
        const moves = kind === 'card' ? legalMoves(viewFor(state, seat)) : null;
        const before = process.cpuUsage();
        const result = choose();
        const used = process.cpuUsage(before);
        const ms = (used.user + used.system) / 1000;
        if (kind === 'contract') {
          // The sixth contract is assigned without asking, so every call here searches.
          times.contract.push(ms);
        } else {
          times.card.push(ms);
          if (moves?.yourTurn && moves.legal.length > 1) times.searched.push(ms);
        }
        return result;
      },
    });
  }
  return times;
}

function spread(ms: number[]): string {
  const sorted = [...ms].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  return `mean ${mean.toFixed(2)}  p95 ${at(0.95).toFixed(2)}  max ${at(1).toFixed(2)}  (n=${sorted.length})`;
}

/**
 * Strength against cost for several sample counts, each used for cards and contracts. Every row plays
 * the same games, so "against default" (row minus the default count, game by game) is far more exact
 * than the two averages.
 */
async function table(games: number, counts: number[]): Promise<void> {
  const scores = async (count: number, opponent: PlayerKind) => {
    const settings = { samples: count, contractSamples: count };
    return (await runGames({ opponent, seed, config: settings }, games)).map((r) => r[0]!);
  };
  const base = { quick: await scores(DEFAULT_CONFIG.samples, 'quick'), greedy: await scores(DEFAULT_CONFIG.samples, 'greedy') };
  console.log(`computer player's average total over ${games} games, seed ${seed} (lower is better)`);
  console.log('samples | vs 3 quick    against default | vs 3 greedy   against default | card ms mean/max | contract ms mean/max');
  for (const count of counts) {
    let line = String(count).padStart(7);
    for (const opponent of ['quick', 'greedy'] as const) {
      const own = await scores(count, opponent);
      line += ` | ${show(own).padEnd(13)} ${show(own.map((score, i) => score - base[opponent][i]!)).padEnd(15)}`;
    }
    // Timed alone on this thread, after the workers have finished.
    const times = measure(3, { samples: count, contractSamples: count });
    const cost = (ms: number[]) =>
      `${(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(2)} / ${Math.max(...ms).toFixed(1)}`;
    console.log(`${line} | ${cost(times.searched).padEnd(16)} | ${cost(times.contract)}`);
  }
}

if (mode === 'b5' || mode === 'b13' || mode === 'quick') {
  const opponent: PlayerKind = mode === 'b5' ? 'random' : mode === 'b13' ? 'greedy' : 'quick';
  await match(opponent, Number(values.games ?? 1000));
} else if (mode === 'timing') {
  const times = measure(Number(values.games ?? 8), config);
  console.log(`CPU ms per choice, one thread, samples ${config.samples}, contract samples ${config.contractSamples}`);
  console.log(`  card, all turns        ${spread(times.card)}`);
  console.log(`  card, with a search    ${spread(times.searched)}`);
  console.log(`  contract               ${spread(times.contract)}`);
} else if (mode === 'table') {
  await table(Number(values.games ?? 2000), values.counts.split(',').map(Number));
} else {
  console.error('usage: node packages/bots/bench/run.ts b5|b13|quick|timing|table');
  process.exitCode = 1;
}
