// Finished games leave memory and are read back from storage (E4, N10).
import { describe, expect, it } from 'vitest';
import { api, autoPlay, NO_DELAYS, Player, start, started, until, type TestServer } from './helpers.ts';

const DAY = 86_400_000;

async function finishedGame(test: TestServer) {
  const table = await started(test, 1);
  autoPlay(table.players);
  // The view that arrived before autoPlay was listening may be this player's turn.
  table.host.onMessage!(table.host.view);
  await until(() => table.host.view.view.phase === 'gameOver', 'the game to end', 30_000);
  return table;
}

const mine = async (player: Player) => (await player.api('/v1/me/game')).body.game;

describe('a finished game', { timeout: 60_000 }, () => {
  it('leaves memory with its last socket and comes back when a member connects', async () => {
    const test = await start({ timing: NO_DELAYS });
    const { host, game } = await finishedGame(test);
    const final = host.view.view;
    expect(test.server.games.peek(game.gameId)).toBeDefined();
    await host.disconnect();
    await until(() => test.server.games.peek(game.gameId) === undefined, 'the game to be evicted');

    expect(await mine(host)).toEqual({
      gameId: game.gameId,
      code: game.code,
      seat: 0,
      status: 'finished',
      left: false,
    });
    await host.connect(game.gameId);
    expect(host.view.view).toEqual(final);
    await host.disconnect();
    await until(() => test.server.games.peek(game.gameId) === undefined, 'the game to be evicted again');

    const stranger = await Player.create(test, 'Vuk');
    await stranger.open(game.gameId);
    stranger.send({ type: 'auth', token: stranger.token, appVersion: '1.0.0' });
    expect(await stranger.closed()).toBe(4003);
    expect(await mine(stranger)).toBeNull();
    // Its code is closed, and the final screen is still reachable.
    const joined = await api(test.url, '/v1/games/join', { token: host.token, body: { code: game.code } });
    expect(joined.body).toEqual({ error: 'codeExpired' });
  });

  it('is not loaded at start, and is still found after a restart', async () => {
    const first = await start({ timing: NO_DELAYS });
    const { host, game } = await finishedGame(first);
    await first.server.close();
    const second = await start({ dataDir: first.dataDir });
    expect(second.logs.find((line) => line.event === 'gamesLoaded')!.fields).toEqual({ count: 0 });
    Object.assign(host, { url: second.url });
    expect(await mine(host)).toMatchObject({ gameId: game.gameId, status: 'finished' });
    await host.connect(game.gameId);
    expect(host.view.view.history).toHaveLength(24);
  });

  it('gives way to an unfinished game, and is forgotten after 30 days', async () => {
    const test = await start({ timing: NO_DELAYS });
    const { host, game } = await finishedGame(test);
    const next = await host.createGame();
    expect(await mine(host)).toMatchObject({ gameId: next.gameId, status: 'lobby' });
    await host.connect(next.gameId);
    host.send({ type: 'leave' });
    await host.closed();
    expect(await mine(host)).toMatchObject({ gameId: game.gameId, status: 'finished' });
    await test.server.close();

    const later = Date.now() + 31 * DAY;
    const clock = { now: () => later, setTimeout: () => 0, clearTimeout: () => {} };
    const second = await start({ dataDir: test.dataDir, clock });
    Object.assign(host, { url: second.url });
    expect(await mine(host)).toBeNull();
  });
});
