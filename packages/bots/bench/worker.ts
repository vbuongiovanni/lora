import { parentPort, workerData } from 'node:worker_threads';
import { matchGame, type MatchSpec } from './match.ts';

const { spec, first, step, games } = workerData as { spec: MatchSpec; first: number; step: number; games: number };
for (let index = first; index < games; index += step) {
  parentPort!.postMessage({ index, totals: matchGame(spec, index) });
}
