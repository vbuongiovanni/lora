// Disconnects, takeover, leaving, pausing and expiry (N9, N10, Q1, Q7, TR28, TR30).
import { describe, expect, it } from 'vitest';
import {
  api,
  breakableStorage,
  FakeClock,
  isMyTurn,
  playOne,
  Player,
  started,
  startWithClock,
  tempDir,
  until,
} from './helpers.ts';

type Test = Awaited<ReturnType<typeof startWithClock>>;

const record = (test: Test, gameId: string) => test.server.games.peek(gameId)!;
const actor = (players: Player[]) => players.find((player) => isMyTurn(player.view.view as never))!;

/** Disconnects and waits until the server has noticed. */
async function drop(test: Test, gameId: string, player: Player): Promise<void> {
  const version = record(test, gameId).version;
  await player.disconnect();
  await until(() => record(test, gameId).version > version, 'the server to notice');
}

describe('takeover (N9)', () => {
  it('hands the seat to a computer after the takeover time, and gives it back', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 2, { limits: { takeoverSeconds: 60 } });
    const [ana, boris] = players as [Player, Player];
    await drop(test, game.gameId, boris);
    await until(() => ana.view.seats[1]!.connected === false, 'Ana to hear');
    await test.clock.advance(59_000);
    expect(record(test, game.gameId).seats[1]).toMatchObject({ takenOver: false });
    await test.clock.advance(1000);
    await until(() => ana.view.seats[1]!.takenOver, 'the takeover');

    const totals = record(test, game.gameId).game!.totals;
    await boris.connect(game.gameId);
    expect(boris.view.seats[1]).toMatchObject({ kind: 'person', connected: true, takenOver: false });
    expect(boris.view.view.totals).toEqual(totals);
  });

  it('keeps the turn limit while a person is away, until the takeover (N8)', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4);
    await playOne(players);
    const away = actor(players);
    const seat = away.view.view.seat;
    const others = players.filter((player) => player !== away);
    await drop(test, game.gameId, away);
    await test.clock.advance(30_300);
    await until(() => others[0]!.view.view.deal!.trick.length === 1, 'the computer’s card');
    expect(record(test, game.gameId).seats[seat]).toMatchObject({ takenOver: false });
  });

  it('gives at least 10 seconds on every return (TR30)', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    await test.clock.advance(25_000);
    for (const wait of [2000, 6000]) {
      await drop(test, game.gameId, slow);
      await test.clock.advance(wait);
      await slow.connect(game.gameId);
      expect(slow.view.timeLeftMs).toBe(10_000);
    }
  });

  it('stops adding time after three reconnections in one turn, so nobody can stall', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    await test.clock.advance(25_000);
    const left: (number | null)[] = [];
    for (let i = 0; i < 5; i++) {
      await drop(test, game.gameId, slow);
      await test.clock.advance(2000);
      await slow.connect(game.gameId);
      left.push(slow.view.timeLeftMs);
    }
    expect(left).toEqual([10_000, 10_000, 10_000, 8000, 6000]);
  });

  it('counts a silent socket as disconnected after 25 seconds (TR28)', async () => {
    const test = await startWithClock({ sockets: {} });
    const { players, game } = await started(test, 2);
    const [ana, boris] = players as [Player, Player];
    for (let i = 0; i < 4; i++) {
      await test.clock.advance(10_000);
      await ana.sync(); // Ana pings; Boris says nothing.
    }
    await until(() => ana.view.seats[1]!.connected === false, 'Boris to count as gone');
    expect(ana.view.seats[0]!.connected).toBe(true);
    expect(await boris.closed()).toBe(1006);
    expect(record(test, game.gameId).seats[1]).toMatchObject({ takeover: expect.anything() });
  });
});

describe('leaving and returning (Q7)', () => {
  it('gives the seat to a computer at once and lets the person return', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 2);
    const [ana, boris] = players as [Player, Player];
    ana.send({ type: 'leave' });
    expect(await ana.closed()).toBe(4005);
    await until(() => boris.view.seats[0]!.takenOver, 'the takeover');
    expect((await ana.api('/v1/me/game')).body.game).toMatchObject({ gameId: game.gameId, left: true });

    // Free to start another game, but then not to return without leaving it.
    const other = await ana.createGame();
    const refused = await ana.api('/v1/games/join', { body: { code: game.code } });
    expect(refused.body).toEqual({ error: 'alreadyInGame', gameId: other.gameId });
    await ana.open(game.gameId);
    ana.send({ type: 'auth', token: ana.token, appVersion: '1.0.0' });
    expect(await ana.closed()).toBe(4006);

    await ana.connect(other.gameId);
    ana.send({ type: 'leave' });
    expect(await ana.closed()).toBe(4005);

    expect((await ana.join(game.code)).seat).toBe(0);
    await ana.connect(game.gameId);
    expect(ana.view.seats[0]).toMatchObject({ takenOver: false, connected: true });
    expect((await ana.api('/v1/me/game')).body.game).toMatchObject({ gameId: game.gameId, left: false });
  });
});

describe('pausing and expiry (Q1, TR30)', () => {
  it('stops every clock while nobody is connected', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    await test.clock.advance(10_000);
    for (const player of players) await drop(test, game.gameId, player);
    const version = record(test, game.gameId).version;
    await test.clock.advance(3_600_000);
    expect(record(test, game.gameId).version).toBe(version);

    await slow.connect(game.gameId);
    expect(slow.view.timeLeftMs).toBe(20_000);
    expect(slow.view.seats.every((seat) => !seat.takenOver)).toBe(true);
  });

  it('freezes the takeover clock during a pause', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 2, { limits: { takeoverSeconds: 60 } });
    const [ana, boris] = players as [Player, Player];
    await drop(test, game.gameId, boris);
    await test.clock.advance(40_000);
    await drop(test, game.gameId, ana);
    await test.clock.advance(3_600_000);
    await ana.connect(game.gameId);
    await test.clock.advance(19_000);
    expect(record(test, game.gameId).seats[1]).toMatchObject({ takenOver: false });
    await test.clock.advance(1000);
    await until(() => record(test, game.gameId).seats[1]!.kind === 'person' && ana.view.seats[1]!.takenOver);
  });

  it('expires after 7 days without activity', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 1);
    const [ana] = players as [Player];
    await drop(test, game.gameId, ana);
    await test.clock.advance(7 * 86_400_000 - 1000);
    expect((await ana.api('/v1/me/game')).body.game).toMatchObject({ gameId: game.gameId });
    await test.clock.advance(3_600_000 + 2000);
    expect((await ana.api('/v1/me/game')).body.game).toBeNull();
    const stranger = await Player.create(test, 'Vuk');
    const response = await api(test.url, '/v1/games/join', { token: stranger.token, body: { code: game.code } });
    expect(response).toMatchObject({ status: 410, body: { error: 'codeExpired' } });
  });

  it('drops a computer’s answer that arrives after everyone has gone', async () => {
    const answers: (() => void)[] = [];
    const test = await startWithClock({
      brain: {
        decide: (task) =>
          new Promise((resolve) =>
            answers.push(() => resolve(task.kind === 'contract' ? task.input.available[0] : task.input.hand[0])),
          ),
        close: () => Promise.resolve(),
      },
    });
    const { players, game } = await started(test, 4);
    await playOne(players);
    await test.clock.advance(30_000);
    await until(() => answers.length === 1);
    for (const player of players) await drop(test, game.gameId, player);
    const version = record(test, game.gameId).version;
    answers[0]!();
    await test.clock.advance(0);
    expect(record(test, game.gameId).version).toBe(version);
  });
});

/** Leaves the game and waits for the server to take it in. */
async function leave(player: Player): Promise<void> {
  player.send({ type: 'leave' });
  await player.closed();
}

describe('a seat that changes hands within one turn (TR30)', () => {
  it.each([
    ['turn', 1, 5000, 55_000],
    ['contract choice', 0, 20_000, 100_000],
    ['turn that was nearly over', 1, 55_000, 10_000],
  ])('gives back the time left on a %s', async (_, moves, spent, back) => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4, { limits: { turnSeconds: 60 } });
    for (let i = 0; i < moves; i++) await playOne(players);
    const slow = actor(players);
    await test.clock.advance(spent);
    await leave(slow);
    await test.clock.advance(1000); // Before the computer moves.
    await slow.connect(game.gameId);
    expect(slow.view.timeLeftMs).toBe(back);
  });

  it('gives back the time left after a takeover', async () => {
    const test = await startWithClock({ timing: { botMinMs: 600_000, botMaxMs: 600_000 } });
    const { players, game } = await started(test, 4, {
      limits: { contractSeconds: 300, takeoverSeconds: 60 },
    });
    const slow = actor(players);
    await drop(test, game.gameId, slow);
    await test.clock.advance(61_000);
    expect(record(test, game.gameId).seats[slow.view.view.seat]).toMatchObject({ takenOver: true });
    await slow.connect(game.gameId);
    expect(slow.view.timeLeftMs).toBe(240_000);
  });

  it('moves with no delay from the second handover, so leaving cannot stall the game', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    const seat = slow.view.view.seat;
    const other = players.find((player) => player !== slow)!;
    await leave(slow);
    await test.clock.advance(1000);
    await slow.connect(game.gameId);
    expect(record(test, game.gameId).game!.deal!.trick).toHaveLength(0);
    await leave(slow);
    await test.clock.advance(0);
    await until(() => other.view.view.deal!.trick.length === 1, 'the computer to play at once');
    expect(other.view.view.deal!.trick[0]!.seat).toBe(seat);
  });

  it('gives no new minimum from the second handover, even to a client that beats the computer', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4);
    await playOne(players);
    const slow = actor(players);
    await test.clock.advance(25_000);
    await leave(slow);
    await slow.connect(game.gameId);
    expect(slow.view.timeLeftMs).toBe(10_000);
    await test.clock.advance(8000);
    await leave(slow);
    await slow.connect(game.gameId); // Back before the computer's timer fires.
    expect(slow.view.timeLeftMs).toBe(2000);
  });
});

describe('pausing after leaving (Q1, Q7)', () => {
  it('pauses once everyone has left on purpose', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 2);
    for (const player of players) await leave(player);
    await until(() => record(test, game.gameId).paused, 'the pause');
    const version = record(test, game.gameId).version;
    await test.clock.advance(3_600_000);
    expect(record(test, game.gameId).version).toBe(version);
  });

  it('pauses once some have left and the rest have disconnected', async () => {
    const test = await startWithClock();
    const { players, game } = await started(test, 4, { limits: { takeoverSeconds: 60 } });
    const [first, ...rest] = players as [Player, ...Player[]];
    await leave(first);
    for (const player of rest) await drop(test, game.gameId, player);
    const version = record(test, game.gameId).version;
    await test.clock.advance(3_600_000);
    expect(record(test, game.gameId).version).toBe(version);
    await rest[0]!.connect(game.gameId);
    expect(rest[0]!.view.seats.map((s) => s.takenOver)).toEqual([true, false, false, false]);
  });
});

describe('clocks across a restart (TR40)', () => {
  /** Restarts on the same data, an hour later. A crash is a shutdown that could not save. */
  async function restart(crash: boolean, spent: number) {
    const dataDir = tempDir();
    const { storage, broken } = breakableStorage(dataDir);
    const clock = new FakeClock();
    const first = await startWithClock({ dataDir, storage, clock });
    const { players, game } = await started(first, 4);
    await playOne(players);
    const slow = actor(players);
    await clock.advance(spent);
    if (crash) {
      // The last save is what a restart goes by; make one now.
      await players.find((player) => player !== slow)!.connect(game.gameId);
      broken.on = true;
    }
    await first.server.close();
    await clock.advance(3_600_000);
    const second = await startWithClock({ dataDir, clock });
    await Object.assign(slow, { url: second.url }).connect(game.gameId);
    return slow.view;
  }

  it.each([
    ['a shutdown', false],
    ['a crash', true],
  ])('keeps the time left after %s, and charges no downtime', async (_, crash) => {
    const view = await restart(crash, 5000);
    expect(view.timeLeftMs).toBe(25_000);
    expect(view.seats.every((seat) => !seat.takenOver)).toBe(true);
  });

  it('gives a turn at least 10 seconds after a restart', async () => {
    expect((await restart(false, 26_000)).timeLeftMs).toBe(10_000);
  });
});
