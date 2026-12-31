// Creating, joining and the lobby (N5, N12-N16, A6, O7, O8, Q7, TR24, TR32, TR85).
import { describe, expect, it } from 'vitest';
import type { LobbyMessage } from '@lora/protocol';
import { api, lobby, Player, start, started, startWithClock } from './helpers.ts';

const isLobby = (players: number) => (m: { type: string }): boolean =>
  m.type === 'lobby' && (m as LobbyMessage).seats.filter((seat) => seat.kind === 'person').length === players;
const names = (message: LobbyMessage) => message.seats.map((seat) => seat.name);
const join = (player: Player, code: string) => player.api('/v1/games/join', { body: { code } });

describe('the lobby', () => {
  it('seats people in join order and shows which seats computers will take (N16)', async () => {
    const test = await start();
    const { players, host, game } = await lobby(test, 3);
    expect(game.code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}$/); // TR24
    expect(game.inviteUrl).toBe(`https://lora.example/j/${game.code}`);
    const seen = await host.next<LobbyMessage>(isLobby(3));
    expect(names(seen)).toEqual(['Player 0', 'Player 1', 'Player 2', null]);
    expect(seen.seats.map((seat) => seat.kind)).toEqual(['person', 'person', 'person', 'computer']);
    expect(players.map((player) => (player.inbox.at(-1) as LobbyMessage).you)).toEqual([0, 1, 2]);
    expect(seen.limits).toEqual({ turnSeconds: 30, contractSeconds: 120, takeoverSeconds: 540 });
    expect(Object.values(seen.options)).toEqual([false, false, false, false]); // O6
  });

  it('lets only the creator change options or start (O7, O8)', async () => {
    const test = await start();
    const { players, host } = await lobby(test, 2, { options: { plusPenalty: true } });
    const other = players[1]!;
    for (const message of [{ type: 'start' }, { type: 'configure', options: { minusBonus: true } }]) {
      other.send(message);
      expect(await other.next((m) => m.type === 'rejected')).toMatchObject({ code: 'notHost' });
    }
    host.send({ type: 'configure', options: { minusBonus: true }, limits: { turnSeconds: 60 } });
    const changed = await other.next<LobbyMessage>((m) => m.type === 'lobby' && m.limits.turnSeconds === 60);
    expect(changed.options).toMatchObject({ plusPenalty: true, minusBonus: true, ruleOf50: false });
    expect(changed.limits).toMatchObject({ contractSeconds: 120 });
    host.send({ type: 'start' }); // A6: before the seats are full.
    const view = await other.nextView();
    expect(view.view.options).toMatchObject({ plusPenalty: true, minusBonus: true });
    expect(view.seats.map((seat) => seat.kind)).toEqual(['person', 'person', 'computer', 'computer']);
    host.send({ type: 'configure', options: { minusBonus: false } });
    expect(await host.next((m) => m.type === 'rejected')).toMatchObject({ code: 'wrongPhase' });
  });

  it('saves and sends nothing when configure changes nothing', async () => {
    const test = await start();
    const { players, host, game } = await lobby(test, 2, { limits: { turnSeconds: 45 } });
    const before = test.server.games.peek(game.gameId)!;
    const heard = players[1]!.inbox.length;
    for (const message of [{}, { options: { ruleOf50: false } }, { limits: { turnSeconds: 45 } }]) {
      host.send({ type: 'configure', ...message });
    }
    await host.sync();
    await players[1]!.sync();
    expect(test.server.games.peek(game.gameId)).toBe(before);
    expect(players[1]!.inbox.slice(heard).map((m) => m.type)).toEqual(['pong']);
  });

  it('takes about two changes a second', async () => {
    const test = await startWithClock();
    const { host, game } = await lobby(test, 1);
    const turn = () => test.server.games.peek(game.gameId)!.limits.turnSeconds;
    for (const turnSeconds of [40, 50, 60]) host.send({ type: 'configure', limits: { turnSeconds } });
    await host.sync();
    expect(host.inbox.filter((m) => m.type === 'rejected')).toMatchObject([{ code: 'rateLimited' }]);
    expect(turn()).toBe(50);
    await test.clock.advance(1000);
    host.send({ type: 'configure', limits: { turnSeconds: 60 } });
    await host.sync();
    expect(turn()).toBe(60);
  });

  it('refuses limits outside their ranges and unknown options', async () => {
    const test = await start();
    const player = await Player.create(test, 'Ana');
    for (const body of [
      { limits: { turnSeconds: 9 } },
      { limits: { turnSeconds: 121 } },
      { limits: { contractSeconds: 29 } },
      { limits: { contractSeconds: 301 } },
      { limits: { takeoverSeconds: 59 } },
      { limits: { takeoverSeconds: 1801 } },
      { options: { jackOfClubs: true } },
    ]) {
      expect(await player.api('/v1/games', { body })).toMatchObject({ status: 400, body: { error: 'invalidRequest' } });
    }
    const edges = { limits: { turnSeconds: 10, contractSeconds: 300, takeoverSeconds: 1800 } };
    expect((await player.api('/v1/games', { body: edges })).status).toBe(201);
  });

  it('passes the creator role on, and closes an empty lobby (Q7)', async () => {
    const test = await start();
    const { players, game } = await lobby(test, 3);
    const [ana, boris, ceca] = players as [Player, Player, Player];
    ana.send({ type: 'leave' });
    expect(await ana.closed()).toBe(4005);
    const after = await boris.next<LobbyMessage>(
      (m) => isLobby(2)(m) && (m as LobbyMessage).you === 0,
    );
    expect(names(after)).toEqual(['Player 1', 'Player 2', null, null]);
    expect((await ana.api('/v1/me/game')).body.game).toBeNull();

    ceca.send({ type: 'leave' });
    await ceca.closed();
    boris.send({ type: 'leave' });
    await boris.closed();
    expect(await join(ana, game.code)).toMatchObject({ status: 410, body: { error: 'codeExpired' } });
  });

  it('gives the last seat to only one of two people joining at once', async () => {
    const test = await start();
    const { game } = await lobby(test, 3);
    const late = [await Player.create(test, 'Dejan'), await Player.create(test, 'Vuk')];
    const answers = await Promise.all(late.map((player) => join(player, game.code)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(answers.find((answer) => answer.status === 409)!.body).toEqual({ error: 'gameFull' });
    expect(test.server.games.peek(game.gameId)!.seats).toHaveLength(4);
  });

  it('says whether a code is wrong, expired, full or started (N14, N15)', async () => {
    const test = await start();
    const full = await lobby(test, 4);
    const running = await started(test, 2);
    const stranger = await Player.create(test, 'Vuk');
    const unused = ['BBBB', 'CCCC', 'DDDD'].find((code) => code !== full.game.code && code !== running.game.code)!;

    expect(await join(stranger, unused)).toMatchObject({ status: 404, body: { error: 'codeNotFound' } });
    expect(await join(stranger, full.game.code)).toMatchObject({ status: 409, body: { error: 'gameFull' } });
    expect(await join(stranger, running.game.code)).toMatchObject({ status: 409, body: { error: 'gameStarted' } });
    // A person returns to their own seat with the same code, in either case of letters.
    expect((await running.players[1]!.join(running.game.code.toLowerCase())).seat).toBe(1);
    expect((await full.players[2]!.join(full.game.code)).seat).toBe(2);
    expect(await join(stranger, 'AAAA')).toMatchObject({ status: 400, body: { error: 'invalidRequest' } });
  });

  it('keeps a guest in at most one unfinished game', async () => {
    const test = await start();
    const first = await lobby(test, 1);
    const second = await lobby(test, 1);
    const expected = { status: 409, body: { error: 'alreadyInGame', gameId: first.game.gameId } };
    expect(await first.host.api('/v1/games', { body: {} })).toMatchObject(expected);
    expect(await join(first.host, second.game.code)).toMatchObject(expected);
    expect((await first.host.api('/v1/me/game')).body.game).toEqual({
      gameId: first.game.gameId,
      code: first.game.code,
      seat: 0,
      status: 'lobby',
      left: false,
    });
  });

  it('takes the name given on create or join (Q2)', async () => {
    const test = await start();
    const { host, game } = await lobby(test, 1);
    await host.api('/v1/games/join', { body: { code: game.code, name: 'Žarko' } });
    const seen = await host.next<LobbyMessage>((m) => m.type === 'lobby' && m.seats[0]!.name === 'Žarko');
    expect(seen.version).toBeGreaterThan(1);
  });

  it('expires an unused lobby after 7 days', async () => {
    const test = await startWithClock();
    const host = await Player.create(test, 'Ana');
    const game = await host.createGame();
    await test.clock.advance(7 * 86_400_000 + 3_600_000);
    expect(test.server.games.peek(game.gameId)).toBeUndefined();
    const late = await Player.create(test, 'Vuk');
    expect(await join(late, game.code)).toMatchObject({ status: 410, body: { error: 'codeExpired' } });
    await host.createGame();
  });
});

describe('access', () => {
  it('tells an old app to update, over HTTP and on the socket (TR85)', async () => {
    const test = await start({ minAppVersion: '2.0.0' });
    expect((await api(test.url, '/v1/config', { version: null })).body).toEqual({ minAppVersion: '2.0.0' });
    expect((await api(test.url, '/healthz', { version: null })).body).toEqual({ ok: true });
    for (const version of ['1.9.9', null]) {
      const response = await api(test.url, '/v1/guests', { body: { name: 'Ana' }, version });
      expect(response).toMatchObject({ status: 426, body: { error: 'updateRequired' } });
    }
    expect((await api(test.url, '/v1/guests', { body: { name: 'Ana' }, version: '2.0.0' })).status).toBe(201);
    const player = await Player.create({ url: test.url }, 'Ana').catch(() => null);
    expect(player).toBeNull();
  });

  it('closes a socket from an old app', async () => {
    const test = await start();
    const { host, game } = await lobby(test, 1);
    await host.open(game.gameId);
    host.send({ type: 'auth', token: host.token, appVersion: '0.9.0' });
    expect(await host.next((m) => m.type === 'rejected')).toMatchObject({ code: 'updateRequired' });
    expect(await host.closed()).toBe(4002);
  });

  it('takes a token only from the header or the auth message (TR16)', async () => {
    const test = await start();
    const { host, game } = await lobby(test, 1);
    expect((await api(test.url, `/v1/me/game?token=${host.token}`)).status).toBe(401);
    expect((await api(test.url, '/v1/me/game', { token: 'x'.repeat(43) })).status).toBe(401);
    const stranger = await Player.create(test, 'Vuk');
    await stranger.open(game.gameId);
    stranger.send({ type: 'auth', token: stranger.token, appVersion: '1.0.0' });
    expect(await stranger.closed()).toBe(4003);
    await stranger.open('00000000-0000-0000-0000-000000000000');
    stranger.send({ type: 'auth', token: stranger.token, appVersion: '1.0.0' });
    expect(await stranger.closed()).toBe(4003);
    await expect(stranger.open('not-a-game')).rejects.toThrow('404');
  });

  it('replaces an older connection of the same guest, who stays connected', async () => {
    const test = await start();
    const { players, host, game } = await lobby(test, 2);
    const other = players[1]!;
    const old = host.socket!;
    const closed = new Promise((resolve) => old.once('close', resolve));
    await host.connect(game.gameId);
    expect(await closed).toBe(4004);
    await host.sync();
    // The old socket's end must not count against the new one.
    host.send({ type: 'configure', options: { ruleOf50: true } });
    const seen = await other.next<LobbyMessage>((m) => m.type === 'lobby' && m.options.ruleOf50);
    expect(seen.seats[0]).toMatchObject({ connected: true });
  });

  it('links to the stores on the invitation page only when configured (TR32)', async () => {
    const plain = await start();
    expect((await api(plain.url, '/j/BCDF')).text).not.toContain('<a ');
    const appStore = 'https://apps.apple.com/app/id1';
    const playStore = 'https://play.google.com/store/apps/details?id=a&hl="x"';
    const test = await start({ storeLinks: { appStore, playStore } });
    const page = (await api(test.url, '/j/BCDF')).text;
    expect(page).toContain(`<a href="${appStore}">App Store</a>`);
    expect(page).toContain('<a href="https://play.google.com/store/apps/details?id=a&#38;hl=&#34;x&#34;">Google Play</a>');
    const one = await start({ storeLinks: { appStore } });
    expect((await api(one.url, '/j/BCDF')).text).not.toContain('Google Play');
  });

  it('serves a minimal invitation page (TR32)', async () => {
    const test = await start();
    const page = await api(test.url, '/j/bcdf', { version: null });
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(page.text).toContain('BCDF');
    for (const path of ['/j/%3Cscript%3E', '/j/<b>', '/j/AAAA', '/j/', '/nothing']) {
      const response = await api(test.url, path);
      expect(response.status).toBe(404);
      expect(response.text).not.toContain('<');
    }
    expect((await api(test.url, '/v1/games', { method: 'DELETE' })).status).toBe(405);
  });
});
