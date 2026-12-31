// Caps on games in play and on authenticated sockets, so one small server is not overrun.
import { describe, expect, it } from 'vitest';
import { lobby, Player, start, started, until, type TestServer } from './helpers.ts';

const capacity = (changed: Record<string, number>) => ({
  capacity: { liveGames: 100, liveGamesPerAddress: 100, sockets: 100, socketsPerAddress: 100, ...changed },
});

const create = (player: Player) => player.api('/v1/games', { body: {} });

const paused = (test: TestServer, gameId: string) =>
  until(() => test.server.games.peek(gameId)!.paused, 'the pause');

describe('games in play', () => {
  it('refuses a new one over the cap, but never the return to a paused one', async () => {
    const test = await start(capacity({ liveGames: 1 }));
    const waiting = await lobby(test, 1);
    const first = await started(test, 1);
    const late = await Player.create(test, 'Vuk');
    expect(await create(late)).toMatchObject({ status: 503, body: { error: 'serverBusy' } });
    waiting.host.send({ type: 'start' });
    expect(await waiting.host.next((m) => m.type === 'rejected')).toMatchObject({ code: 'serverBusy' });

    await first.host.disconnect();
    await paused(test, first.game.gameId); // A paused game does not count.
    waiting.host.send({ type: 'start' });
    await waiting.host.nextView();
    await first.host.connect(first.game.gameId); // Over the cap now, and still let back.
    expect(first.host.view.view.seat).toBe(0);
  });

  it('counts them per address', async () => {
    const test = await start({ ...capacity({ liveGamesPerAddress: 1 }), trustedProxies: ['127.0.0.1'] });
    const home = { 'x-forwarded-for': '203.0.113.7' };
    const elsewhere = { 'x-forwarded-for': '198.51.100.9' };
    const host = await Player.create(test, 'Ana');
    const game = await host.createGame();
    await host.connect(game.gameId, home);
    host.send({ type: 'start' });
    await host.nextView();
    const second = await Player.create(test, 'Boris');
    const refused = await second.api('/v1/games', { body: {}, headers: home });
    expect(refused.body).toEqual({ error: 'serverBusy' });
    expect((await second.api('/v1/games', { body: {}, headers: elsewhere })).status).toBe(201);
  });
});

describe('authenticated sockets', () => {
  it.each([
    ['in total', 'sockets'],
    ['per address', 'socketsPerAddress'],
  ])('are capped %s, without refusing a replacement', async (_, limit) => {
    const test = await start(capacity({ [limit]: 2 }));
    const { players, game } = await lobby(test, 2);
    const third = await Player.create(test, 'Ceca');
    await third.join(game.code);
    await third.open(game.gameId);
    third.send({ type: 'auth', token: third.token, appVersion: '1.0.0' });
    expect(await third.next((m) => m.type === 'rejected')).toMatchObject({ code: 'serverBusy' });
    expect(await third.closed()).toBe(4011);

    await players[1]!.connect(game.gameId); // Its own place.
    await players[1]!.disconnect();
    await third.connect(game.gameId);
  });
});
