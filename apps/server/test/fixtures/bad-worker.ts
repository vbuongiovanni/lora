// A computer player that fails on request.
import { parentPort } from 'node:worker_threads';

parentPort?.on('message', (task: { kind: string }) => {
  if (task.kind === 'crash') throw new Error('crash');
  if (task.kind === 'hang') for (;;);
  parentPort?.postMessage(task.kind);
});
