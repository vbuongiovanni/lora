// A fault in one action or one player's view does not stop a game.
import { describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@lora/protocol';
import { isMyTurn, playOne, start, started, startWithClock, until, type Player } from './helpers.ts';

const fault = vi.hoisted(() => ({ refuse: 0, throwOnApply: 0, throwOnReturn: 0 }));

vi.mock('@lora/rules', async (original) => {
  const real = await original<typeof import('@lora/rules')>();
  return {
    ...real,
    apply(...args: Parameters<typeof real.apply>) {
      if (fault.throwOnApply > 0) {
        fault.throwOnApply--;
        throw new Error('injected');
      }
      if (fault.refuse > 0) {
        fault.refuse--;
        return { ok: false, error: { code: 'wrongPhase' } };
      }
      return real.apply(...args);
    },
  };
});

vi.mock('../src/settle.ts', async (original) => {
  const real = await original<typeof import('../src/settle.ts')>();
  return {
    ...real,
    graceOnReturn(...args: Parameters<typeof real.graceOnReturn>) {
      if (fault.throwOnReturn > 0) {
        fault.throwOnReturn--;
        throw new Error('injected');
      }
      return real.graceOnReturn(...args);
    },
  };
});

const actor = (players: Player[]) => players.find((player) => isMyTurn(player.view.view as never))!;

describe('containment', () => {
  it.each([
    ['is refused', 'refuse', 2],
    ['throws', 'throwOnApply', 1],
  ] as const)('tries a timer’s action again when it %s', async (_, kind, times) => {
    const test = await startWithClock();
    const { players } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    const version = slow.view.version;
    fault[kind] = times;
    await test.clock.advance(30_300);
    await slow.sync();
    expect(slow.view.version).toBe(version);
    await test.clock.advance(5000);
    await slow.nextView((m) => m.version > version);
  });

  it('keeps sending to the others and keeps time when one player’s view fails', async () => {
    let unlucky = '';
    const test = await startWithClock({
      onSend: ({ guestId }, message: ServerMessage) => {
        if (message.type === 'view' && guestId === unlucky) throw new Error('injected');
      },
    });
    const { players, game } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    const [first] = players.filter((player) => player !== slow);
    const seat = first!.view.view.seat;
    unlucky = (test.server.games.peek(game.gameId)!.seats[seat] as { guestId: string }).guestId;
    const others = players.filter((player) => player !== first);

    slow.send({ type: 'playCard', moveId: 'first-card', version: slow.view.version, card: cardOf(slow) });
    await until(() => others.every((p) => p.view.view.deal!.trick.length === 1), 'the others to see it');
    expect(await first!.closed()).toBe(1011);
    await test.clock.advance(30_300);
    await until(() => others.every((p) => p.view.view.deal!.trick.length === 2), 'the clock to run on');
  });

  it('forgets a connection that failed while being set up', async () => {
    const test = await start();
    const { players, game } = await started(test, 2);
    const [ana, boris] = players as [Player, Player];
    await boris.disconnect();
    await until(() => ana.view.seats[1]!.connected === false, 'the news');
    fault.throwOnReturn = 1;
    await boris.open(game.gameId);
    boris.send({ type: 'auth', token: boris.token, appVersion: '1.0.0' });
    expect(await boris.closed()).toBe(1011);
    await ana.connect(game.gameId); // A change, so that she is sent the seats again.
    expect(ana.view.seats[1]).toMatchObject({ connected: false });
  });
});

function cardOf(player: Player): number {
  const { deal } = player.view.view;
  const led = deal!.trick[0];
  const follow = led === undefined ? [] : deal!.hand.filter((card) => card >> 3 === led.card >> 3);
  return (follow[0] ?? deal!.hand[0])!;
}
