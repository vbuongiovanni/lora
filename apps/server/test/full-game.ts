// A whole game through the real server, computer players in their worker thread (N6, E1, TR72).
import type { ServerMessage, ViewMessage } from '@lora/protocol';
import { expect } from 'vitest';
import { workerBrain } from '../src/brain.ts';
import { seatOf } from '../src/record.ts';
import { autoPlay, lobby, NO_DELAYS, start, until, type TestServer } from './helpers.ts';
import { cardsIn, leakIn } from './inspect.ts';

/** What every client must agree on (N6). */
function common(message: ViewMessage) {
  const { deal, seat: _, ...view } = message.view;
  if (deal === null) return view;
  const { hand: __, ...table } = deal;
  return { ...view, deal: table };
}

export async function fullGame(people: number): Promise<void> {
  const leaks: string[] = [];
  let test: TestServer | undefined;
  let inspected = 0;
  test = await start({
    brain: workerBrain({ config: { samples: 2, contractSamples: 2 } }),
    timing: NO_DELAYS,
    onSend: ({ gameId, guestId }, message: ServerMessage) => {
      const record = test!.server.games.peek(gameId)!;
      const leak = leakIn(message, seatOf(record, guestId)!, record);
      if (leak) leaks.push(leak);
      inspected++;
    },
  });
  const table = await lobby(test, people, { options: { ruleOf50: true } });
  let cardsSeen = 0;
  autoPlay(table.players);
  for (const player of table.players) {
    const answer = player.onMessage!;
    player.onMessage = (message) => {
      if (message.type === 'view') cardsSeen += cardsIn(message).length;
      answer(message);
    };
  }
  table.host.send({ type: 'start' });
  await until(
    () => table.players.every((p) => p.inbox.some((m) => m.type === 'view' && m.view.phase === 'gameOver')),
    'the game to end',
    60_000,
  );

  expect(leaks).toEqual([]);
  expect(cardsSeen).toBeGreaterThan(1000); // The inspector had cards to look at.
  const received = table.players.flatMap((p) => p.inbox.filter((m) => m.type === 'view' || m.type === 'lobby'));
  expect(inspected).toBe(received.length);
  expect(table.players.flatMap((p) => p.inbox.filter((m) => m.type === 'rejected'))).toEqual([]);

  const byVersion = new Map<number, unknown>();
  for (const player of table.players) {
    expect(player.view.view.history).toHaveLength(24);
    for (const message of player.inbox) {
      if (message.type !== 'view') continue;
      const seen = byVersion.get(message.version);
      if (seen) expect(common(message)).toEqual(seen);
      else byVersion.set(message.version, common(message));
    }
  }
  expect(byVersion.size).toBeGreaterThan(24 * 20);
  expect(test.server.games.peek(table.game.gameId)!.status).toBe('finished');
  expect(test.logs.filter((line) => /Failed|Refused|Error/.test(line.event))).toEqual([]);
  // TR35: no token, code or card list in the logs.
  const logged = JSON.stringify(test.logs);
  for (const player of table.players) expect(logged).not.toContain(player.token);
  expect(logged).not.toContain(table.game.code);
  expect(logged).not.toContain('hand');
}
