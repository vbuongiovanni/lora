// Rate limits, sizes and malformed input (TR10, TR28, TR33).
import { connect } from 'node:net';
import { describe, expect, it } from 'vitest';
import { addressReader } from '../src/address.ts';
import { RateLimiter, DEFAULT_RATES, type Rates } from '../src/rate-limit.ts';
import { sendBounded } from '../src/socket.ts';
import { api, lobby, NO_RATE_LIMITS, Player, start, startWithClock, until } from './helpers.ts';

const rates = (changed: Partial<Rates>): Rates => ({ ...NO_RATE_LIMITS, ...changed });
const join = (player: Player, code: string, headers?: Record<string, string>) =>
  player.api('/v1/games/join', { body: { code }, headers: headers ?? {} });

describe('rate limits (TR33)', () => {
  it('makes a guest or address wait after 10 wrong codes in 10 minutes', async () => {
    const test = await startWithClock({
      rates: rates({ wrongCodes: DEFAULT_RATES.wrongCodes }),
      trustedProxies: ['127.0.0.1'],
    });
    const home = { 'x-forwarded-for': '203.0.113.7' };
    const elsewhere = { 'x-forwarded-for': '198.51.100.9' };
    const ana = await Player.create(test, 'Ana');
    const boris = await Player.create(test, 'Boris');
    for (let i = 0; i < 10; i++) expect((await join(ana, 'BBBB', home)).status).toBe(404);
    const blocked = await join(ana, 'BBBB', elsewhere); // The guest is held wherever they are.
    expect(blocked).toMatchObject({ status: 429, body: { error: 'rateLimited', retryAfterSeconds: 600 } });
    expect(blocked.headers.get('retry-after')).toBe('600');
    expect((await join(boris, 'BBBB', home)).status).toBe(429); // And so is the address.
    expect((await join(boris, 'BBBB', elsewhere)).status).toBe(404);
    await test.clock.advance(600_000);
    expect((await join(ana, 'BBBB', home)).status).toBe(404);
  });

  it('ignores a forwarded address unless the proxy is trusted', async () => {
    const test = await start({ rates: rates({ guests: { limit: 2, windowMs: 60_000 } }) });
    for (const [i, status] of [201, 201, 429].entries()) {
      const response = await api(test.url, '/v1/guests', {
        body: { name: 'Ana' },
        headers: { 'x-forwarded-for': `203.0.113.${i}` },
      });
      expect(response.status).toBe(status);
    }
  });

  it('limits new games per guest', async () => {
    const test = await start({ rates: rates({ gamesPerGuest: { limit: 1, windowMs: 60_000 } }) });
    const player = await Player.create(test, 'Ana');
    await player.createGame();
    expect((await player.api('/v1/games', { body: {} })).status).toBe(429);
  });

  it('keeps a bounded number of keys', () => {
    const limiter = new RateLimiter({ limit: 1, windowMs: 1000 }, () => 0, 100);
    for (let i = 0; i < 1000; i++) limiter.record(`key ${i}`);
    expect(limiter.size).toBe(100);
  });

  it('cannot be made to forget a key that has to wait', () => {
    const limiter = new RateLimiter({ limit: 2, windowMs: 1000 }, () => 0, 100);
    limiter.record('attacker');
    limiter.record('attacker');
    for (let i = 0; i < 10_000; i++) limiter.record(`rotating ${i}`);
    expect(limiter.retryAfterMs('attacker')).toBeGreaterThan(0);
    expect(limiter.size).toBeLessThanOrEqual(200);
  });

  it('also counts IPv6 by /56 and /48, with higher limits', async () => {
    const test = await start({
      rates: rates({ wrongCodes: { limit: 2, windowMs: 600_000 }, guests: { limit: 2, windowMs: 600_000 } }),
      trustedProxies: ['127.0.0.1'],
    });
    const from = (address: string) => ({ 'x-forwarded-for': address });
    const guest = async (address: string) =>
      (await api(test.url, '/v1/guests', { body: { name: 'Ana' }, headers: from(address) })).status;
    // A new /64 every time: the /56 allows four times as many, the /48 ten times as many.
    const results: number[] = [];
    for (let i = 0; i < 9; i++) results.push(await guest(`2001:db8:0:${i.toString(16)}::1`));
    expect(results).toEqual([201, 201, 201, 201, 201, 201, 201, 201, 429]);
    for (let block = 1; results.filter((status) => status === 201).length < 20; block++) {
      results.push(await guest(`2001:db8:0:${block.toString(16)}00::1`));
    }
    expect(await guest('2001:db8:0:ff00::1')).toBe(429);
    expect(await guest('2001:db8:1::1')).toBe(201);
  });

  it('counts wrong codes and new games by prefix too', async () => {
    const test = await start({
      rates: rates({
        wrongCodes: { limit: 1, windowMs: 600_000 },
        gamesPerAddress: { limit: 1, windowMs: 600_000 },
      }),
      trustedProxies: ['127.0.0.1'],
    });
    const from = (i: number) => ({ 'x-forwarded-for': `2001:db8:0:${i.toString(16)}::1` });
    const wrong: number[] = [];
    const games: number[] = [];
    for (let i = 0; i < 5; i++) {
      const player = await Player.create(test, 'Ana');
      wrong.push((await join(player, 'BBBB', from(i))).status);
      games.push((await player.api('/v1/games', { body: {}, headers: from(i) })).status);
    }
    expect(wrong).toEqual([404, 404, 404, 404, 429]);
    expect(games).toEqual([201, 201, 201, 201, 429]);
  });

  it('warns when wrong codes are tried unusually often', async () => {
    const test = await start({ rates: rates({ wrongCodesGlobal: { limit: 3, windowMs: 600_000 } }) });
    const player = await Player.create(test, 'Ana');
    const warnings = () => test.logs.filter((line) => line.event === 'manyWrongCodes').length;
    for (let i = 0; i < 2; i++) await join(player, 'BBBB');
    expect(warnings()).toBe(0);
    for (let i = 0; i < 5; i++) await join(player, 'BBBB');
    expect(warnings()).toBe(1);
  });

  it('warns, not too often, about a forwarded address from an untrusted peer', async () => {
    const test = await start();
    for (let i = 0; i < 3; i++) {
      await api(test.url, '/v1/config', { headers: { 'x-forwarded-for': '203.0.113.7' } });
    }
    expect(test.logs.filter((line) => line.event === 'untrustedForwardedFor')).toHaveLength(1);
  });

  it('limits socket upgrades before looking at the path, and drops the connection', async () => {
    const test = await start({ rates: rates({ connections: { limit: 2, windowMs: 60_000 } }) });
    const port = test.server.port;
    /** Sends an upgrade request, and keeps its own side of the connection open. */
    const upgrade = async () => {
      const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
      let reply = '';
      let failed = false;
      socket.on('data', (data) => (reply += data));
      socket.on('error', () => (failed = true));
      socket.write('GET /nowhere HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
      await new Promise((resolve) => socket.on('end', resolve));
      // Writing to a destroyed connection is answered with a reset.
      await until(() => {
        if (!failed) socket.write('more');
        return failed;
      }, 'the server to drop the connection', 2000);
      socket.destroy();
      return reply.split('\r\n')[0];
    };
    expect([await upgrade(), await upgrade(), await upgrade()]).toEqual([
      'HTTP/1.1 404 Not Found',
      'HTTP/1.1 404 Not Found',
      'HTTP/1.1 429 Too Many Requests',
    ]);
  });

  it('reads the address a trusted proxy added, and groups IPv6 by /64', () => {
    const read = addressReader(['10.0.0.0/8']);
    const request = (peer: string, forwarded?: string) =>
      read({ socket: { remoteAddress: peer }, headers: { 'x-forwarded-for': forwarded } } as never);
    expect(request('::ffff:10.1.2.3', '1.2.3.4, 203.0.113.7')).toBe('203.0.113.7');
    expect(request('10.1.2.3', 'nonsense')).toBe('10.1.2.3');
    expect(request('192.0.2.1', '203.0.113.7')).toBe('192.0.2.1');
    expect(request('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2');
    expect(request('2001:db8::1')).toBe('2001:db8:0:0');
  });
});

describe('malformed and oversized input (TR10)', () => {
  it('refuses bad HTTP bodies', async () => {
    const test = await start();
    for (const body of ['{', '[]', '{"name":""}', '{"name":"Ana","admin":true}']) {
      expect(await api(test.url, '/v1/guests', { body })).toMatchObject({
        status: 400,
        body: { error: 'invalidRequest' },
      });
    }
    const huge = JSON.stringify({ name: 'a'.repeat(10_000) });
    expect(await api(test.url, '/v1/guests', { body: huge })).toMatchObject({
      status: 413,
      body: { error: 'payloadTooLarge' },
    });
  });

  it('refuses bad socket messages without acting on them', async () => {
    const test = await start();
    const { host, game } = await lobby(test, 1);
    const version = test.server.games.peek(game.gameId)!.version;
    for (const bad of ['{', '"start"', '{"type":"pass"}', '{"type":"start","extra":1}']) {
      host.send(bad);
      expect(await host.next((m) => m.type === 'rejected')).toMatchObject({ code: 'invalidMessage' });
    }
    host.socket!.send(Buffer.from('{"type":"start"}')); // Binary.
    await host.sync();
    expect(test.server.games.peek(game.gameId)!.version).toBe(version);
    host.send(JSON.stringify({ type: 'ping', pad: 'x'.repeat(5000) }));
    expect(await host.closed()).toBe(1009);
  });

  it('closes a socket that does not authenticate first, or in time', async () => {
    const test = await startWithClock();
    const { host, game } = await lobby(test, 1);
    await host.open(game.gameId);
    host.send({ type: 'start' });
    expect(await host.closed()).toBe(4001);
    await host.open(game.gameId);
    host.send({ type: 'auth', token: 'x'.repeat(43), appVersion: '1.0.0' });
    expect(await host.closed()).toBe(4001);
    await host.open(game.gameId);
    await test.clock.advance(5000);
    expect(await host.closed()).toBe(4010);
  });

  it('closes a socket that sends too fast', async () => {
    const test = await start({ rates: rates({ messages: { limit: 5, windowMs: 60_000 } }) });
    const { host } = await lobby(test, 1);
    for (let i = 0; i < 10; i++) host.send({ type: 'ping' });
    expect(await host.closed()).toBe(4008);
  });

  it('counts ping frames, which are answered without reaching the message handler', async () => {
    const test = await start({ rates: rates({ messages: { limit: 5, windowMs: 60_000 } }) });
    const { host } = await lobby(test, 1);
    for (let i = 0; i < 10; i++) host.socket!.ping();
    expect(await host.closed()).toBe(1006);
  });

  it('drops a client that has stopped reading', () => {
    const calls: string[] = [];
    const socket = (bufferedAmount: number) => ({
      readyState: 1 as const,
      bufferedAmount,
      send: () => calls.push('send'),
      terminate: () => calls.push('terminate'),
    });
    sendBounded(socket(10) as never, { type: 'pong' }, 100);
    sendBounded(socket(101) as never, { type: 'pong' }, 100);
    expect(calls).toEqual(['send', 'terminate']);
  });
});
