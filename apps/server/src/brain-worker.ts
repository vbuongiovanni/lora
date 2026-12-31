import { randomInt } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { chooseCard, chooseContract, type BotConfig } from '@lora/bots';
import type { BotTask } from './brain.ts';

const random = (maxExclusive: number): number => randomInt(maxExclusive);
const config = workerData as Partial<BotConfig>;

parentPort?.on('message', (task: BotTask) => {
  parentPort?.postMessage(
    task.kind === 'card' ? chooseCard(task.input, random, config) : chooseContract(task.input, random, config),
  );
});
