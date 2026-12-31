// How much memory the containers use with 25 solo games, the launch size (TR63). The players come
// through Caddy, and think for half a second to two seconds. Numbers for time say little about the
// launch server: a developer's computer has no processor limit like its (TR75).
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { autoPlay, startTable, type Table } from './client.ts';
import { docker, type Images, type Stack } from './stack.ts';

const GAMES = 25;
const SECONDS = 60;

const mebibytes = (usage: string): number => {
  const [, value, unit] = /^([\d.]+)\s*([KMG])iB/.exec(usage.trim())!;
  return Number(value) * { K: 1 / 1024, M: 1, G: 1024 }[unit as 'K' | 'M' | 'G'];
};

export async function measureMemory(stack: Stack, images: Images): Promise<void> {
  const released = await stack.script('release.sh', images.v1);
  assert.equal(released.code, 0, released.out);
  await stack.answering();
  const ids = {
    lora: await stack.id('lora'),
    caddy: await stack.id('caddy'),
    litestream: await stack.id('litestream'),
  };

  const samples: Record<string, { memory: number; cpu: number }[]> = { lora: [], caddy: [], litestream: [] };
  const sample = async () => {
    const lines = await docker('stats', '--no-stream', '--format', '{{.ID}};{{.MemUsage}};{{.CPUPerc}}', ...Object.values(ids));
    for (const line of lines.split('\n')) {
      const [id, memory, cpu] = line.split(';') as [string, string, string];
      const name = Object.entries(ids).find(([, full]) => full.startsWith(id))![0];
      samples[name]!.push({ memory: mebibytes(memory), cpu: Number(cpu.replace('%', '')) });
    }
  };
  await sample();
  const idle = samples.lora![0]!.memory;

  const tables: Table[] = [];
  const stops: (() => void)[] = [];
  let moves = 0;
  for (let i = 0; i < GAMES; i++) {
    const table = await startTable(stack, 1);
    stops.push(autoPlay(table.players[0]!, () => 500 + Math.random() * 1500, () => moves++));
    tables.push(table);
  }

  const end = Date.now() + SECONDS * 1000;
  while (Date.now() < end) await sample();
  for (const stop of stops) stop();
  let refused = 0;
  for (const table of tables) {
    const player = table.players[0]!;
    assert.equal(player.closeCode, null, 'a player was dropped');
    refused += player.inbox.filter((message) => message.type === 'rejected').length;
    player.drop();
  }

  await stack.saveLogs();
  const log = stack.log('lora');
  const times = (event: string): number[] =>
    [...log.matchAll(new RegExp(`"event":"${event}".*?"ms":([\\d.]+)`, 'g'))].map((m) => Number(m[1])).sort((a, b) => a - b);
  const p95 = (values: number[]) => values[Math.ceil(values.length * 0.95) - 1];
  const serverMoves = times('move');
  const computerMoves = times('computerMove');

  console.log(`     ${GAMES} solo games, ${SECONDS} s, ${moves} moves by people, ${computerMoves.length} by computers`);
  console.log(`     lora before any game: ${idle.toFixed(0)} MiB`);
  for (const [name, values] of Object.entries(samples)) {
    const memory = values.map((value) => value.memory);
    const cpu = values.slice(1).map((value) => value.cpu);
    console.log(
      `     ${name.padEnd(10)} memory max ${Math.max(...memory).toFixed(0)} MiB, ` +
        `processor mean ${(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(0)}% of one core (${values.length} samples)`,
    );
  }
  console.log(`     move to every view sent: p95 ${p95(serverMoves)} ms; computer choice with queueing: p95 ${p95(computerMoves)} ms`);
  console.log(`     refused moves: ${refused}`);
  assert(serverMoves.length > 100, 'too few moves to measure anything');
  assert.doesNotMatch(log, /"level":"error"/);
}
