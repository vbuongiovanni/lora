// Resent and stale moves, and saves that fail (TR13, TR20, TR21, TR26).
import { describe, expect, it } from 'vitest';
import {
  breakableStorage,
  isMyTurn,
  lobby,
  moveFor,
  playOne,
  start,
  started,
  startWithClock,
  tempDir,
  until,
  type Player,
} from './helpers.ts';

const actor = (players: Player[]) => players.find((player) => isMyTurn(player.view.view as never))!;

describe('resent and stale moves', () => {
  it('acknowledges a resent move without playing it again, also after a restart', async () => {
    const dataDir = tempDir();
    const first = await start({ dataDir });
    const { players, game } = await started(first, 4);
    await playOne(players);
    const mover = actor(players);
    const move = moveFor(mover.view);
    mover.send(move);
    const applied = await mover.nextView((m) => m.ack !== undefined && m.version > 2);
    const moveId = (move as { moveId: string }).moveId;
    expect(applied.ack).toBe(moveId);

    mover.send(move);
    const again = await mover.nextView();
    expect(again).toMatchObject({ ack: moveId, version: applied.version, events: [] });

    await first.server.close();
    const second = await start({ dataDir });
    const back = Object.assign(mover, { url: second.url });
    await back.connect(game.gameId);
    const before = back.view.view.deal!;
    expect(before.trick).toHaveLength(1);
    back.send(move);
    const acked = await back.nextView((m) => m.ack !== undefined);
    expect(acked.ack).toBe(moveId);
    expect(acked.view.deal).toEqual(before);
  });

  it('rejects a stale version and sends the current view', async () => {
    const test = await start();
    const { players } = await started(test, 4);
    await playOne(players);
    const mover = actor(players);
    const version = mover.view.version;
    const move = { ...moveFor(mover.view), version: version - 1 };
    mover.send(move);
    expect(await mover.next((m) => m.type === 'rejected')).toMatchObject({
      code: 'staleVersion',
      moveId: (move as { moveId: string }).moveId,
    });
    expect((await mover.nextView()).version).toBe(version);
    mover.send({ ...moveFor(mover.view), version: version + 1 });
    expect(await mover.next((m) => m.type === 'rejected')).toMatchObject({ code: 'staleVersion' });
  });

  it('keeps a move current when only someone’s connection changed', async () => {
    const test = await start();
    const { players, game } = await started(test, 4);
    await playOne(players);
    const mover = actor(players);
    const move = moveFor(mover.view);
    const other = players.find((player) => player !== mover)!;
    await other.disconnect();
    await until(() => mover.view.seats.some((seat) => !seat.connected), 'the news');
    mover.send(move);
    expect((await mover.nextView((m) => m.ack !== undefined)).view.deal!.trick).toHaveLength(1);
    expect(test.server.games.peek(game.gameId)!.status).toBe('playing');
  });

  it('refuses illegal and out-of-turn moves with a reason code (X8)', async () => {
    const test = await start();
    const { players } = await started(test, 4);
    await playOne(players);
    const mover = actor(players);
    const waiting = players.find((player) => player !== mover)!;
    const card = waiting.view.view.deal!.hand[0]!;
    waiting.send({ type: 'playCard', moveId: 'out-of-turn', version: waiting.view.version, card });
    expect(await waiting.next((m) => m.type === 'rejected')).toMatchObject({ code: 'notYourTurn' });
    mover.send({ type: 'playCard', moveId: 'not-my-card', version: mover.view.version, card });
    expect(await mover.next((m) => m.type === 'rejected')).toMatchObject({ code: 'cardNotInHand' });
    mover.send({ type: 'start' });
    expect(await mover.next((m) => m.type === 'rejected')).toMatchObject({ code: 'wrongPhase' });
  });
});

describe('a save that fails (TR20)', () => {
  it('sends no new state and does not advance memory', async () => {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const test = await start({ dataDir, storage });
    const { players, game } = await started(test, 4);
    await playOne(players);
    const mover = actor(players);
    const move = moveFor(mover.view);
    const before = test.server.games.peek(game.gameId)!;
    const received = players.map((player) => player.inbox.length);

    broken.on = true;
    mover.send(move);
    await mover.next((m) => m.type === 'rejected' && m.code === 'saveFailed');
    for (const player of players) await player.sync();
    const news = players.map((player, i) => player.inbox.slice(received[i]).map((m) => m.type));
    expect(news.flat().filter((type) => type === 'view')).toEqual([]);
    expect(test.server.games.peek(game.gameId)).toBe(before);
    expect(test.logs.some((line) => line.event === 'saveFailed')).toBe(true);

    broken.on = false;
    mover.send(move);
    expect((await mover.nextView((m) => m.ack !== undefined)).version).toBe(before.version + 1);
  });

  it('tries a timer’s action again until it is saved', async () => {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const test = await startWithClock({ dataDir, storage });
    const { players, game } = await started(test, 4);
    await playOne(players);
    const version = test.server.games.peek(game.gameId)!.version;
    broken.on = true;
    await test.clock.advance(35_000);
    expect(test.server.games.peek(game.gameId)!.version).toBe(version);
    broken.on = false;
    await test.clock.advance(60_000);
    await until(() => players[0]!.view.version > version, 'the computer’s card');
  });

  it('refuses a new game that cannot be saved', async () => {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const test = await start({ dataDir, storage });
    const { host } = await lobby(test, 1);
    host.send({ type: 'leave' });
    await host.closed();
    broken.on = true;
    expect(await host.api('/v1/games', { body: {} })).toMatchObject({ status: 500, body: { error: 'saveFailed' } });
  });
});

describe('other saves that fail (TR20)', () => {
  it('leaves the lobby as it was when the start cannot be saved', async () => {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const test = await start({ dataDir, storage });
    const { host, game } = await lobby(test, 2);
    const before = test.server.games.peek(game.gameId)!;
    broken.on = true;
    host.send({ type: 'start' });
    expect(await host.next((m) => m.type === 'rejected')).toMatchObject({ code: 'saveFailed' });
    expect(test.server.games.peek(game.gameId)).toBe(before);
    broken.on = false;
    host.send({ type: 'start' });
    expect((await host.nextView()).view.phase).toMatch(/choosingContract|playing/);
  });

  it('closes a connection that cannot be saved, and takes it on the next try', async () => {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const test = await startWithClock({ dataDir, storage });
    const { players, game } = await started(test, 2);
    const boris = players[1]!;
    await boris.disconnect();
    await until(() => players[0]!.view.seats[1]!.connected === false, 'the news');
    const before = test.server.games.peek(game.gameId)!;

    broken.on = true;
    await boris.open(game.gameId);
    boris.send({ type: 'auth', token: boris.token, appVersion: '1.0.0' });
    expect(await boris.next((m) => m.type === 'rejected')).toMatchObject({ code: 'saveFailed' });
    expect(await boris.closed()).toBe(1011);
    expect(test.server.games.peek(game.gameId)).toBe(before);

    broken.on = false;
    await boris.connect(game.gameId);
    expect(boris.view.seats[1]).toMatchObject({ connected: true });
  });

  it('records a disconnect once saving works again', async () => {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const test = await startWithClock({ dataDir, storage });
    const { players, game } = await started(test, 2);
    const [ana, boris] = players as [Player, Player];
    const before = test.server.games.peek(game.gameId)!;
    broken.on = true;
    await boris.disconnect();
    await until(() => test.logs.some((line) => line.event === 'saveFailed'), 'the failed save');
    expect(test.server.games.peek(game.gameId)).toBe(before);
    broken.on = false;
    await test.clock.advance(60_000);
    await until(() => ana.view.seats[1]!.connected === false, 'the news');
    expect(test.server.games.peek(game.gameId)!.seats[1]).toMatchObject({ takeover: expect.anything() });
  });

  it('keeps the person in their seat when leaving cannot be saved', async () => {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const test = await start({ dataDir, storage });
    const { players, game } = await started(test, 2);
    const [ana, boris] = players as [Player, Player];
    broken.on = true;
    boris.send({ type: 'leave' });
    expect(await boris.next((m) => m.type === 'rejected')).toMatchObject({ code: 'saveFailed' });
    await boris.sync();
    expect(boris.closeCode).toBeNull();
    expect(test.server.games.peek(game.gameId)!.seats[1]).toMatchObject({ left: false, takenOver: false });
    broken.on = false;
    boris.send({ type: 'leave' });
    expect(await boris.closed()).toBe(4005);
    await until(() => ana.view.seats[1]!.takenOver, 'the takeover');
  });
});
