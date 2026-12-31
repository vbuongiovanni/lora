// The computer's worker thread, and what happens when it fails (TR38).
import { expect, it } from 'vitest';
import { newDeck } from '@lora/rules';
import { workerBrain, type BotTask } from '../src/brain.ts';
import { NO_DELAYS, playOne, started, start } from './helpers.ts';

const task = (kind: string) => ({ kind }) as unknown as BotTask;
const failing = () => new URL('./fixtures/bad-worker.ts', import.meta.url);

it('chooses a card and a contract in the worker', async () => {
  const brain = workerBrain({ config: { samples: 1, contractSamples: 1 } });
  const hand = newDeck().slice(0, 8);
  const options = { plusPenalty: false, minusBonus: false, kingLastTrick: false };
  const contract = await brain.decide({
    kind: 'contract',
    input: { seat: 0, options, hand, available: ['minus', 'lora'] },
  });
  expect(['minus', 'lora']).toContain(contract);
  const card = await brain.decide({
    kind: 'card',
    input: {
      seat: 0,
      options,
      contract: 'minus',
      hand,
      handSizes: [8, 8, 8, 8],
      trick: [],
      tricks: [],
      loraMoves: [],
    },
  });
  expect(hand).toContain(card);
  await brain.close();
});

it('replaces a worker that crashes or hangs', async () => {
  const brain = workerBrain({ workerUrl: failing(), timeoutMs: 1000 });
  await expect(brain.decide(task('crash'))).rejects.toThrow('crashed');
  expect(await brain.decide(task('first'))).toBe('first');
  const hung = expect(brain.decide(task('hang'))).rejects.toThrow('timed out');
  const queued = brain.decide(task('second'));
  await hung;
  expect(await queued).toBe('second');
  await brain.close();
});

it.each([
  ['fails', () => Promise.reject(new Error('no'))],
  ['answers nonsense', () => Promise.resolve(99)],
])('keeps the game going when the computer %s', async (_, decide) => {
  const test = await start({ brain: { decide, close: () => Promise.resolve() }, timing: NO_DELAYS });
  const { players, game } = await started(test, 1);
  for (let i = 0; i < 4; i++) await playOne(players);
  // The computers kept playing in between: at least two rounds are done, whatever the contract.
  const { history, deal } = test.server.games.peek(game.gameId)!.game!;
  const plays = deal!.tricks.length * 4 + deal!.trick.length + deal!.loraMoves.length;
  expect(history.length > 0 || plays >= 8).toBe(true);
});
