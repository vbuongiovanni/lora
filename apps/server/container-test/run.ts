// TR74: the real containers, behind Caddy, with Litestream copying to a folder volume.
//
//   npm run test:containers                 # needs Docker; a few minutes
//   npm run test:containers -- --memory     # also measures memory with 25 solo games
//
// Kept out of the vitest run: it builds images and starts containers.
import assert from 'node:assert/strict';
import { appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  autoPlay,
  https,
  isTurn,
  moveFor,
  playOne,
  seen,
  startTable,
  until,
  type SentMove,
  type Table,
} from './client.ts';
import { measureMemory } from './memory.ts';
import { checkFirewall, checkScripts } from './scripts.ts';
import {
  buildTools,
  cleanUp,
  docker,
  extras,
  prefix,
  publishImages,
  run,
  scratch,
  Stack,
  type Images,
} from './stack.ts';

let failures = 0;

async function step<T>(name: string, body: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    const result = await body();
    console.log(`ok   ${name} (${((performance.now() - started) / 1000).toFixed(1)} s)`);
    return result;
  } catch (error) {
    console.log(`FAIL ${name}`);
    throw error;
  }
}

const release = async (stack: Stack, image: string, expected = 0) => {
  await stack.saveLogs();
  const result = await stack.script('release.sh', image);
  assert.equal(result.code, expected, `release.sh exited ${result.code}\n${result.out}`);
  return result.out;
};

const reconnect = async (table: Table) => {
  await Promise.all(table.players.map((player) => player.reconnect(table.gameId)));
};

const disconnected = (table: Table) =>
  until('every socket to close', () => table.players.every((player) => player.closeCode !== null));

/**
 * TR26, TR74: a move sent as the turn's time runs out. The server shows its own choice 300 ms
 * after the deadline, and a move that arrives first wins; either way exactly one card is played.
 */
async function raceTheTimer(stack: Stack, lateMs: number): Promise<'person' | 'server'> {
  const table = await startTable(stack, 4, 10);
  await playOne(table); // the contract; the first card now has a 10 second clock
  const mover = table.players.find((player) => isTurn(player.view))!;
  const { version, timeLeftMs } = mover.latest!;
  assert(timeLeftMs !== null && timeLeftMs <= 10_000);
  const move = moveFor(mover.latest!) as SentMove['move'];
  await sleep(timeLeftMs + lateMs);
  mover.send(move);
  const acked = () => mover.inbox.some((m) => m.type === 'view' && m.ack === move.moveId);
  const refused = () => mover.inbox.some((m) => m.type === 'rejected' && m.moveId === move.moveId);
  await until('an answer to the move', () => acked() || refused());
  await sleep(1000); // long enough for the loser to have done harm
  assert(!(acked() && refused()), 'the move was both accepted and refused');
  for (const player of table.players) {
    assert.equal(player.latest!.version, version + 1, 'not exactly one change');
    assert.equal(player.view.deal!.trick.length, 1, 'not exactly one card');
    player.drop();
  }
  return acked() ? 'person' : 'server';
}

/** Play, crashes, releases and going back, one after another on one stack. */
async function releases(stack: Stack, images: Images): Promise<void> {
  await step('first release starts the whole stack', async () => {
    await release(stack, images.v1);
    await stack.answering();
    assert.equal(await stack.runningImage(), images.v1);
    assert.match(await stack.compose('logs', 'restore'), /no matching backups found/);
  });

  const table = await step('four people play over TLS and WebSocket', async () => {
    const started = await startTable(stack, 4);
    for (let i = 0; i < 6; i++) await playOne(started);
    return started;
  });
  // A solo game: its computer players write all the way through, while Litestream copies.
  const solo = await startTable(stack, 1);
  const stopSolo = autoPlay(solo.players[0]!, () => 200);

  await step('a move racing the turn timer: exactly one of them counts (TR26)', async () => {
    const winners = await Promise.all([100, 300, 900].map((late) => raceTheTimer(stack, late)));
    console.log(`     sent 100, 300 and 900 ms after the deadline, the card was the: ${winners.join(', ')}'s`);
    assert.equal(winners[0], 'person');
    assert.equal(winners[2], 'server');
  });

  await step('a second Lora process on the same data is refused (TR42)', async () => {
    const volume = `${stack.name}_lora-data`;
    const second = await run('docker', [
      'run', '--rm', '--name', `${stack.name}-second`, '--memory', '128m', '--network', 'none',
      '--volume', `${volume}:/data`, '--env', 'PUBLIC_BASE_URL=https://localhost',
      '--env', 'TRUSTED_PROXY=none', images.local,
    ]);
    assert.equal(second.code, 75, second.out);
    assert.match(second.out, /another Lora process/);
  });

  await step('SIGKILL mid-game, then exactly the same state (TR62)', async () => {
    const last = await playOne(table);
    const before = seen(table);
    const id = await stack.id('lora');
    await stack.saveLogs();
    await docker('kill', '--signal', 'KILL', id);
    await disconnected(table);
    // An invitation opened while Lora is down: Caddy logs an error, which must not hold the code.
    assert.equal((await https(stack, '/j/BCDF')).status, 502);
    await docker('start', id);
    await stack.answering();
    await reconnect(table);
    assert.deepEqual(seen(table), before);
    // The last move sent again is acknowledged and changes nothing.
    last.player.send(last.move);
    await until('the acknowledgement', () => last.player.latest?.ack === last.move.moveId);
    assert.deepEqual(seen(table), before);
    await playOne(table);
  });

  await step('a crashed server process is started again by itself (TR55)', async () => {
    const before = seen(table);
    const id = await stack.id('lora');
    await stack.saveLogs();
    // Process 1 is Docker's init; its only child is the server.
    await docker('exec', id, 'bash', '-c', 'kill -9 $(cat /proc/1/task/1/children)');
    await until('a restart', async () => (await stack.inspect(id, '{{.RestartCount}}')) !== '0', 30_000);
    await disconnected(table);
    await stack.answering();
    await reconnect(table);
    assert.deepEqual(seen(table), before);
  });

  await step('a release: `closing`, reconnect, same game, only Lora replaced (TR40, TR50)', async () => {
    const before = seen(table);
    const others = [await stack.id('caddy'), await stack.id('litestream')];
    const releasing = release(stack, images.v2);
    await disconnected(table);
    const closedAt = performance.now();
    for (const player of table.players) {
      assert(player.inbox.some((message) => message.type === 'closing'), 'no `closing` message');
      assert.equal(player.closeCode, 1001);
    }
    await reconnect(table);
    const away = (performance.now() - closedAt) / 1000;
    console.log(`     players were away ${away.toFixed(1)} s (TR61 target: 30 s)`);
    assert(away < 30);
    await releasing;
    assert.deepEqual(seen(table), before);
    assert.equal(await stack.runningImage(), images.v2);
    assert.deepEqual(stack.released(), { current: images.v2, previous: images.v1 });
    assert.deepEqual([await stack.id('caddy'), await stack.id('litestream')], others);
  });

  await step('a release that fails its health check is rolled back (TR51)', async () => {
    const before = seen(table);
    const output = await release(stack, images.bad, 1);
    assert.match(output, /previous version is running again/);
    assert.equal(await stack.runningImage(), images.v2);
    assert.deepEqual(stack.released(), { current: images.v2, previous: images.v1 });
    await stack.answering();
    await reconnect(table);
    assert.deepEqual(seen(table), before);
    await playOne(table);
  });

  await step('going back one version, and refusing anything but our own digests', async () => {
    const before = seen(table);
    await release(stack, '--previous');
    assert.equal(await stack.runningImage(), images.v1);
    await reconnect(table);
    assert.deepEqual(seen(table), before);
    const foreign = `registry.example/lora@sha256:${'0'.repeat(64)}`;
    for (const wrong of [`${images.repository}:v1`, foreign, `${images.v1} --privileged`]) await release(stack, wrong, 2);
    assert.equal(await stack.runningImage(), images.v1);
  });

  await step('stop.sh and start.sh, as at a reboot (TR55)', async () => {
    const before = seen(table);
    await stack.saveLogs();
    assert.equal((await stack.script('stop.sh')).code, 0);
    await disconnected(table);
    const started = await stack.script('start.sh');
    assert.equal(started.code, 0, started.out);
    await stack.answering();
    await reconnect(table);
    assert.deepEqual(seen(table), before);
  });

  await step('a changed litestream.yml is applied by start.sh, to Litestream alone', async () => {
    const ids = async () => [await stack.id('lora'), await stack.id('caddy'), await stack.id('litestream')];
    const before = seen(table);
    const [lora, caddy, litestream] = await ids();
    await stack.saveLogs();
    appendFileSync(join(stack.home, 'litestream.yml'), '# changed by the test\n');
    assert.equal((await stack.script('start.sh')).code, 0);
    const after = await ids();
    assert.deepEqual(after.slice(0, 2), [lora, caddy]);
    assert.notEqual(after[2], litestream, 'Litestream still runs with the old settings');
    assert.equal((await stack.script('start.sh')).code, 0);
    assert.deepEqual(await ids(), after, 'a second run replaced something');
    assert.deepEqual(seen(table), before);
  });

  await step('logs: no tokens or join codes, proxy trusted, no save failed', async () => {
    await stack.saveLogs();
    stopSolo();
    const all = ['lora', 'caddy', 'litestream', 'restore'].map((service) => stack.log(service)).join('\n');
    assert.match(stack.log('caddy'), /"status":502/, 'the Caddy error was not captured');
    assert(!stack.log('caddy').includes('/j/'), 'Caddy logged an invitation path');
    for (const secret of ['BCDF', table.code, solo.code]) assert(!all.includes(secret), 'a join code is in the logs');
    for (const player of [...table.players, ...solo.players]) assert(!all.includes(player.token), 'a token is in the logs');
    const lora = stack.log('lora');
    assert.match(lora, /"event":"computerMove"/, 'the solo game did not move');
    assert.doesNotMatch(lora, /"level":"error"|untrustedForwardedFor|stopTimedOut/);
    assert.doesNotMatch(stack.log('litestream'), /"level":"ERROR"/);
  });
  for (const player of [...table.players, ...solo.players]) player.drop();
}

/** The data disk is lost: the database comes back from the Litestream copy. */
async function restore(stack: Stack, images: Images): Promise<void> {
  await step('restore: a game is played and copied', async () => {
    await release(stack, images.v1);
    await stack.answering();
  });
  const table = await startTable(stack, 4);
  for (let i = 0; i < 7; i++) await playOne(table);

  const loseTheDisk = async () => {
    const before = seen(table);
    await sleep(4000); // TR47: the copy is made about every second.
    await stack.saveLogs();
    // No warning: nobody gets to make a last copy.
    await docker('kill', '--signal', 'KILL', await stack.id('litestream'), await stack.id('lora'));
    await disconnected(table);
    await stack.compose('rm', '--force', '--stop', 'lora', 'litestream', 'restore');
    await docker('volume', 'rm', `${stack.name}_lora-data`);
    await stack.compose('up', '--detach');
    await stack.answering();
    const log = await stack.compose('logs', '--no-log-prefix', 'restore');
    assert.doesNotMatch(log, /no matching backups/);
    await reconnect(table);
    assert.deepEqual(seen(table), before);
  };

  await step('restore into a new volume and resume the game (TR48)', async () => {
    await loseTheDisk();
    for (let i = 0; i < 3; i++) await playOne(table);
  });
  await step('a second restore: copying went on after the first', loseTheDisk);

  // The commands of "Restoring from backup" in infra/README.md.
  const litestream = (...args: string[]) =>
    stack.compose('run', '--rm', '--no-deps', '--entrypoint', 'litestream', 'restore', 'restore', '-config', '/etc/litestream.yml', ...args);
  const onDisk = (command: string) =>
    stack.compose('run', '--rm', '--no-deps', '--entrypoint', 'sh', 'restore', '-c', command);
  await step('guide: practise a restore beside the running database (TR48)', async () => {
    const before = seen(table);
    await litestream('-o', '/tmp/check.db', '-integrity-check', 'full', '/data/lora.db');
    assert.deepEqual(seen(table), before);
  });
  await step('guide: stop, set the damaged database aside, start: it is restored', async () => {
    const before = seen(table);
    await sleep(4000);
    await stack.saveLogs();
    assert.equal((await stack.script('stop.sh')).code, 0);
    await disconnected(table);
    await onDisk('cd /data && for f in lora.db lora.db-wal lora.db-shm; do if [ -f $f ]; then mv $f $f.damaged; fi; done');
    const started = await stack.script('start.sh');
    assert.equal(started.code, 0, started.out);
    await stack.answering();
    await reconnect(table);
    assert.deepEqual(seen(table), before);
    await playOne(table);
  });
  await step('guide: go back to an earlier moment', async () => {
    const earlier = seen(table);
    await sleep(4000);
    const moment = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    await sleep(2000);
    await playOne(table);
    await sleep(4000);
    await stack.saveLogs();
    assert.equal((await stack.script('stop.sh')).code, 0);
    await disconnected(table);
    await onDisk('cd /data && rm -rf .lora.db-litestream && for f in lora.db lora.db-wal lora.db-shm; do if [ -f $f ]; then mv $f $f.old; fi; done');
    await litestream('-timestamp', moment, '/data/lora.db');
    // In Google Cloud: `gcloud storage mv`, so that the new history starts clean.
    await onDisk('mv /replica/lora /replica/lora-before-restore');
    const started = await stack.script('start.sh');
    assert.equal(started.code, 0, started.out);
    await stack.answering();
    await reconnect(table);
    assert.deepEqual(seen(table), earlier);
    await playOne(table);
    await sleep(3000);
    await onDisk('test -d /replica/lora'); // copying started again
  });
  // A second volume stands in for a temporary disk made from a snapshot of the data disk.
  const snapshot = `${stack.name}-snapshot`;
  extras.volumes.push(snapshot);
  const withSnapshot = (command: string) =>
    stack.compose('run', '--rm', '--no-deps', '--user', '0', '--volume', `${snapshot}:/snapshot`, '--entrypoint', 'sh', 'restore', '-c', command);
  await step('guide: put the database back from a disk snapshot, older than the bucket (TR48)', async () => {
    const then = seen(table);
    await sleep(4000);
    // Everything on the disk, as a snapshot has it, Litestream's notes included.
    await withSnapshot('cp -a /data/. /snapshot/');
    for (let i = 0; i < 3; i++) await playOne(table);
    await sleep(4000);
    await stack.saveLogs();
    assert.equal((await stack.script('stop.sh')).code, 0);
    await disconnected(table);
    await withSnapshot(
      'cd /data && for f in lora.db lora.db-wal lora.db-shm; do if [ -f $f ]; then mv $f $f.damaged; fi; done && ' +
        'cp -p /snapshot/lora.db . && if [ -f /snapshot/lora.db-wal ]; then cp -p /snapshot/lora.db-wal .; fi && ' +
        'rm -rf .lora.db-litestream',
    );
    await onDisk('mv /replica/lora /replica/lora-before-snapshot');
    const started = await stack.script('start.sh');
    assert.equal(started.code, 0, started.out);
    await stack.answering();
    await reconnect(table);
    assert.deepEqual(seen(table), then);
    await playOne(table);
  });
  await step('after that, a lost disk is still restored from the bucket', loseTheDisk);
  await stack.saveLogs();
  assert.doesNotMatch(stack.log('lora'), /"level":"error"|untrustedForwardedFor/);
  for (const player of table.players) player.drop();
}

const started = performance.now();
let images: Images | undefined;
const stacks: Stack[] = [];
let cleaning: Promise<void> | undefined;
const finish = () =>
  (cleaning ??= cleanUp(images).then(() => rmSync(scratch, { recursive: true, force: true })));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void finish().then(() => process.exit(130)));

try {
  console.log(`container tests, resources named ${prefix}-*`);
  const tools = await step('build an Ubuntu image with the server\'s tools', buildTools);
  await step('startup, disks, apt locks, sudo and monitoring, in Ubuntu', () => checkScripts(tools));
  await step('the firewall: connection limit and metadata server', () => checkFirewall(tools));
  images = await step('build the image and publish three versions to a local registry', publishImages);
  const first = new Stack('a', images);
  const second = new Stack('b', images);
  stacks.push(first, second);
  await first.prepare(1);
  await second.prepare(2);
  // Independent stacks, so they run at the same time.
  const results = await Promise.allSettled([releases(first, images), restore(second, images)]);
  for (const [index, result] of results.entries()) {
    if (result.status === 'fulfilled') continue;
    failures++;
    console.log(result.reason);
    console.log(await stacks[index]!.compose('logs', '--tail', '30').catch((error) => String(error)));
  }
  if (process.argv.includes('--memory') && failures === 0) {
    await Promise.all(stacks.map((stack) => stack.remove()));
    const third = new Stack('c', images);
    stacks.push(third);
    // Every simulated player arrives from one address, which is normally limited to 20 games.
    await third.prepare(3, { LORA_TEST_GAMES_PER_ADDRESS: '100', LITESTREAM_CHECKPOINT_INTERVAL: '1m' });
    await step('memory with 25 solo games for a minute', () => measureMemory(third, images!));
  }
} catch (error) {
  failures++;
  console.log(error);
} finally {
  await finish();
}
console.log(`${failures === 0 ? 'PASSED' : 'FAILED'} in ${((performance.now() - started) / 1000).toFixed(0)} s`);
process.exit(failures === 0 ? 0 : 1);
