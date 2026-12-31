// TR72: proves the inspection can fail, by building messages that give away another hand.
import type { ServerMessage } from '@lora/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seatOf } from '../src/record.ts';
import { client, lobby, start, type TestServer } from './helpers.ts';
import { leakIn } from './inspect.ts';

const leak = vi.hoisted(() => ({ how: 'none' as 'none' | 'inHand' | 'newField' }));

vi.mock('../src/messages.ts', async (original) => {
  const real = await original<typeof import('../src/messages.ts')>();
  return {
    ...real,
    messageFor(...args: Parameters<typeof real.messageFor>) {
      const [record, seat] = args;
      const message = real.messageFor(...args);
      if (message.type !== 'view' || leak.how === 'none') return message;
      const stolen = record.game!.deal!.hands[(seat + 1) % 4]![0]!;
      const deal = message.view.deal!;
      const leaky =
        leak.how === 'inHand'
          ? { ...deal, hand: [...deal.hand.slice(1), stolen] }
          : { ...deal, otherHands: [stolen] };
      return { ...message, view: { ...message.view, deal: leaky } };
    },
  };
});

async function leaksInFirstViews(): Promise<string[]> {
  const found: string[] = [];
  let test: TestServer | undefined;
  test = await start({
    onSend: ({ gameId, guestId }, message: ServerMessage) => {
      const record = test!.server.games.peek(gameId)!;
      const leaked = leakIn(message, seatOf(record, guestId)!, record);
      if (leaked) found.push(leaked);
    },
  });
  const table = await lobby(test, 2);
  table.host.socket!.send(JSON.stringify({ type: 'start' }));
  await new Promise((resolve) => setTimeout(resolve, 100));
  return found;
}

describe('the card inspection', () => {
  beforeEach(() => {
    leak.how = 'none';
    client.strict = false;
  });

  it('passes an honest server', async () => {
    expect(await leaksInFirstViews()).toEqual([]);
  });

  it('catches an opponent card put into the hand', async () => {
    leak.how = 'inHand';
    expect((await leaksInFirstViews()).join()).toMatch(/cards \d+ sent to seat/);
  });

  it('catches an extra field', async () => {
    leak.how = 'newField';
    expect(await leaksInFirstViews()).toContain('a field outside the protocol');
  });
});
