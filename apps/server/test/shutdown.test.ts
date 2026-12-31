// Stopping (TR40): clients are told first, clocks are saved together, and it cannot hang.
import { expect, it } from 'vitest';
import type { ServerMessage } from '@lora/protocol';
import { systemClock } from '../src/clock.ts';
import { Games, type Peer } from '../src/games.ts';
import { DEFAULT_CAPACITY } from '../src/games.ts';
import { DEFAULT_TIMING } from '../src/settle.ts';
import { sqliteStorage } from '../src/sqlite.ts';
import type { Storage } from '../src/storage.ts';
import { stopWithin } from '../src/stop.ts';
import { instantBrain, tempDir, until } from './helpers.ts';

it('sends `closing` before saving, and saves only games that were running, at once', () => {
  const order: string[] = [];
  const real = sqliteStorage(tempDir(), () => {});
  const storage: Storage = {
    ...real,
    saveGames: (records) => {
      order.push(`save ${records.length}`);
      real.saveGames(records);
    },
    saveGame: (...args) => {
      order.push('single save');
      real.saveGame(...args);
    },
  };
  const games = new Games({
    storage,
    clock: systemClock,
    brain: instantBrain,
    timing: DEFAULT_TIMING,
    capacity: DEFAULT_CAPACITY,
    log: () => {},
    publicBaseUrl: 'https://lora.example',
  });
  const peer = (): Peer => ({
    address: '127.0.0.1',
    send: (message: ServerMessage) => {
      if (message.type === 'closing') order.push('closing');
    },
    close: () => {},
  });
  // Two running games, one of them then paused, and a lobby.
  const tables = ['a', 'b', 'c'].map((name) => {
    const guest = { id: name, name, language: 'en' as const, usedAt: 0 };
    storage.createGuest(guest, name);
    const created = games.create(guest, {}, '127.0.0.1');
    if (!created.ok) throw new Error(created.error);
    const socket = peer();
    games.connect(created.record.id, guest, socket);
    return { id: created.record.id, guest, socket };
  });
  for (const { id, guest, socket } of tables.slice(0, 2)) {
    games.handle(id, guest.id, socket, { type: 'start' }, 0);
  }
  games.disconnect(tables[1]!.id, tables[1]!.guest.id, tables[1]!.socket);

  order.length = 0;
  games.shutdown();
  expect(order).toEqual(['closing', 'closing', 'save 1']);
  expect(games.peek(tables[0]!.id)!.paused).toBe(true);
  real.close();
});

it('gives up on a stop that hangs', async () => {
  const exits: number[] = [];
  stopWithin(() => new Promise(() => {}), (code) => exits.push(code), () => {}, 20);
  await until(() => exits.length === 1, 'the deadline', 1000);
  expect(exits).toEqual([1]);
});
