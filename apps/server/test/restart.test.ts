// The process killed or stopped mid-game (TR40, TR43, TR62), and a saved game that cannot be read.
import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { isMyTurn, moveFor, playOne, started, start, tempDir, until, type Player } from './helpers.ts';

const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null) child.kill('SIGKILL');
});

/** Starts a server script and waits until it listens. */
async function launch(script: string, env: Record<string, string>) {
  const path = fileURLToPath(new URL(script, import.meta.url));
  const child = spawn(process.execPath, [path], {
    env: { PATH: process.env.PATH, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(child);
  let output = '';
  child.stdout!.on('data', (data) => (output += data));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  await until(
    () => /"event":"listening"/.test(output) || child.exitCode !== null,
    'the server to listen',
    15_000,
  );
  if (child.exitCode !== null) throw new Error(output);
  const port = Number(/"event":"listening","port":(\d+)/.exec(output)![1]);
  return { child, url: `http://127.0.0.1:${port}`, exited, output: () => output };
}

/** Everything each player can see of the game: hands, table, history, contracts and totals. */
const seen = (players: Player[]) => players.map((player) => structuredClone(player.view.view));

describe('the server process', () => {
  it('loses and repeats no accepted move when killed mid-game (TR62)', { timeout: 60_000 }, async () => {
    const env = { DATA_DIR: tempDir() };
    const first = await launch('./child-server.ts', env);
    // Four people, so nothing moves unless a test client moves it.
    const { players, game } = await started(first, 4);
    const sent: { player: Player; move: { moveId: string } }[] = [];
    // A contract, a whole trick and part of the next.
    for (let i = 0; i < 7; i++) {
      await until(() => players.some((p) => isMyTurn(p.view.view as never)), 'a turn');
      const player = players.find((p) => isMyTurn(p.view.view as never))!;
      const move = moveFor(player.view) as { moveId: string; type: string; version: number };
      const before = player.view.version;
      player.send(move);
      await until(() => players.every((p) => p.view.version > before), 'everyone to see the move');
      sent.push({ player, move });
    }
    const accepted = seen(players);
    expect(accepted[0]!.deal!.contract).not.toBeNull();
    expect(accepted[0]!.deal!.tricks).toHaveLength(1);
    first.child.kill('SIGKILL'); // Straight after the last acknowledgement.
    await first.exited;

    const second = await launch('./child-server.ts', env);
    for (const player of players) await Object.assign(player, { url: second.url }).connect(game.gameId);
    await until(() => players.every((p) => p.view.seats.every((seat) => seat.connected)), 'everyone back');
    expect(seen(players)).toEqual(accepted);
    // Every move sent again, the contract choice too, is acknowledged and changes nothing.
    for (const { player, move } of sent) {
      player.send(move);
      await player.nextView((m) => m.ack === move.moveId);
    }
    expect(seen(players)).toEqual(accepted);
    await playOne(players);
  });

  it('sends `closing` on SIGTERM, exits cleanly and resumes (TR40)', { timeout: 60_000 }, async () => {
    const env = {
      DATA_DIR: tempDir(),
      PORT: '0',
      HOST: '127.0.0.1',
      PUBLIC_BASE_URL: 'https://lora.example',
      TRUSTED_PROXY: 'none',
    };
    const first = await launch('../src/main.ts', env);
    const { players, game } = await started(first, 2);
    const [ana, boris] = players as [Player, Player];
    const dealt = seen(players);
    first.child.kill('SIGTERM');
    expect(await first.exited).toBe(0);
    for (const player of players) {
      await player.next((m) => m.type === 'closing');
      expect(await player.closed()).toBe(1001);
    }
    // TR35: nothing secret in the logs of a real run.
    expect(first.output()).not.toContain(ana.token);
    expect(first.output()).not.toContain(game.code);

    const second = await launch('../src/main.ts', env);
    for (const player of players) Object.assign(player, { url: second.url });
    await ana.connect(game.gameId);
    await boris.connect(game.gameId);
    expect(seen(players)).toEqual(dealt);
    expect(ana.view.seats.every((seat) => !seat.takenOver)).toBe(true);
    second.child.kill('SIGTERM');
    expect(await second.exited).toBe(0);
  });

  it('refuses to start with a bad configuration', async () => {
    await expect(launch('../src/main.ts', { DATA_DIR: tempDir(), PORT: 'eighty' })).rejects.toThrow(
      /Invalid configuration\. PORT.*PUBLIC_BASE_URL/,
    );
  }, 20_000);
});

describe('a corrupt saved game', () => {
  it('is skipped, and the server starts with the others', async () => {
    const dataDir = tempDir();
    const first = await start({ dataDir });
    const bad = await started(first, 1);
    const good = await started(first, 1);
    await first.server.close();

    const db = new DatabaseSync(join(dataDir, 'lora.db'));
    db.prepare('UPDATE games SET state = ? WHERE id = ?').run('{"schemaVersion":1', bad.game.gameId);
    db.close();

    const second = await start({ dataDir });
    expect(second.logs.filter((line) => line.event === 'corruptGame')).toMatchObject([
      { fields: { gameId: bad.game.gameId } },
    ]);
    expect(second.server.games.peek(bad.game.gameId)).toBeUndefined();
    Object.assign(good.host, { url: second.url });
    await good.host.connect(good.game.gameId);
    expect(good.host.view.view.deal!.hand.length).toBeGreaterThan(0);
  });
});
