// Computer turns run in a worker thread, so a search never blocks other games (TR38).
import { Worker } from 'node:worker_threads';
import type { BotConfig, ContractInput, PlayInput } from '@lora/bots';

/** A computer is given only its narrowed input, never the game (B2). */
export type BotTask = { kind: 'card'; input: PlayInput } | { kind: 'contract'; input: ContractInput };

export interface Brain {
  /** The card or the contract. Rejects if the computer failed; the caller then picks itself. */
  decide(task: BotTask): Promise<unknown>;
  close(): Promise<void>;
}

export interface WorkerBrainOptions {
  config?: Partial<BotConfig>;
  /** A worker that has not answered by then is replaced. */
  timeoutMs?: number;
  workerUrl?: URL;
}

interface Job {
  task: BotTask;
  resolve(choice: unknown): void;
  reject(error: Error): void;
}

export function workerBrain(options: WorkerBrainOptions = {}): Brain {
  const { timeoutMs = 5000, workerUrl = new URL('./brain-worker.ts', import.meta.url) } = options;
  const queue: Job[] = [];
  let worker: Worker | null = null;
  let current: { job: Job; timer: NodeJS.Timeout } | null = null;
  let closed = false;

  const finish = (settleJob: (job: Job) => void): void => {
    if (current === null) return;
    const { job, timer } = current;
    current = null;
    clearTimeout(timer);
    settleJob(job);
    pump();
  };

  const discard = (reason: string): void => {
    const old = worker;
    worker = null;
    void old?.terminate();
    finish((job) => job.reject(new Error(reason)));
  };

  const start = (): Worker => {
    const started = new Worker(workerUrl, { workerData: options.config ?? {} });
    // Events from a worker that was already replaced are ignored.
    started.on('message', (choice) => {
      if (worker === started) finish((job) => job.resolve(choice));
    });
    started.on('error', () => {
      if (worker === started) discard('computer player crashed');
    });
    started.on('exit', () => {
      if (worker === started) discard('computer player stopped');
    });
    return started;
  };

  // One task at a time, so the time limit measures the search and not the queue.
  const pump = (): void => {
    if (closed || current !== null) return;
    const job = queue.shift();
    if (job === undefined) return;
    current = { job, timer: setTimeout(() => discard('computer player timed out'), timeoutMs) };
    try {
      worker ??= start();
      worker.postMessage(job.task);
    } catch (error) {
      discard(error instanceof Error ? error.message : 'computer player failed');
    }
  };

  return {
    decide(task) {
      return new Promise((resolve, reject) => {
        queue.push({ task, resolve, reject });
        pump();
      });
    },
    async close() {
      closed = true;
      queue.length = 0;
      if (current !== null) clearTimeout(current.timer);
      current = null;
      const old = worker;
      worker = null;
      await old?.terminate();
    },
  };
}
