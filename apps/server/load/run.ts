// Simulated players against the real server process: how long from receiving a move to sending
// every view (TR60), with many solo games at once. Not part of the test suite.
//
//   npm run load -- [--games 25] [--seconds 60] [--data-dir PATH]
//
// --data-dir puts the database on the disk to be measured, and leaves it there.
//
// A developer's computer hides the processor limit of the launch server (TR75), so run this there
// before trusting the numbers for TR63.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { APP_VERSION_HEADER, PING_INTERVAL_MS, serverMessageSchema, type ClientMessage } from '@lora/protocol';
import { legalMoves, type SeatView } from '@lora/rules';
import { WebSocket } from 'ws';

const { values } = parseArgs({
  options: {
    games: { type: 'string', default: '25' },
    seconds: { type: 'string', default: '60' },
    'data-dir': { type: 'string' },
  },
});
const games = Number(values.games);
const seconds = Number(values.seconds);
if (!(games >= 1 && seconds >= 1)) throw new Error('--games and --seconds must be 1 or more');

const givenDir = values['data-dir'];
const dataDir = givenDir ?? mkdtempSync(join(tmpdir(), 'lora-load-'));
const server = spawn(process.execPath, [fileURLToPath(new URL('../src/main.ts', import.meta.url))], {
  env: {
    PATH: process.env.PATH,
    DATA_DIR: dataDir,
    HOST: '127.0.0.1',
    PORT: '0',
    PUBLIC_BASE_URL: 'https://lora.example',
    // Each simulated player gets an address of their own, so the rate limits act as in real life.
    TRUSTED_PROXY: '127.0.0.1',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});

const moveMs: number[] = [];
const computerMs: number[] = [];
const problems = new Map<string, number>();
const note = (problem: string): void => void problems.set(problem, (problems.get(problem) ?? 0) + 1);

const listening = new Promise<number>((resolve, reject) => {
  server.once('exit', () => reject(new Error('the server did not start')));
  createInterface({ input: server.stdout! }).on('line', (line) => {
    const entry = JSON.parse(line) as { event: string; level: string; ms: number; port: number };
    if (entry.event === 'listening') resolve(entry.port);
    else if (entry.event === 'move') moveMs.push(entry.ms);
    else if (entry.event === 'computerMove') computerMs.push(entry.ms);
    if (entry.level !== 'info') note(`server: ${entry.event}`);
  });
});
const port = await listening;

const roundTripMs: number[] = [];
let done = false;
const sockets: WebSocket[] = [];

async function player(index: number): Promise<void> {
  const address = { 'x-forwarded-for': `10.1.${index >> 8}.${index & 255}` };
  const call = async (path: string, body: object, token?: string): Promise<any> => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: {
        ...address,
        [APP_VERSION_HEADER]: '1.0.0',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    return response.json();
  };

  const { token } = await call('/v1/guests', { name: `Load ${index}` });
  const { gameId } = await call('/v1/games', {}, token);
  const socket = new WebSocket(`ws://127.0.0.1:${port}/v1/games/${gameId}/socket`, { headers: address });
  sockets.push(socket);
  const send = (message: ClientMessage): void => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  const pings = setInterval(() => send({ type: 'ping' }), PING_INTERVAL_MS);
  socket.on('close', (code) => {
    clearInterval(pings);
    if (!done) note(`socket closed ${code}`);
  });
  socket.on('open', () => send({ type: 'auth', token, appVersion: '1.0.0' }));

  let answered = -1;
  let sent: { moveId: string; at: number } | null = null;
  socket.on('message', (data) => {
    const message = serverMessageSchema.parse(JSON.parse(String(data)));
    if (message.type === 'lobby') return send({ type: 'start' });
    if (message.type === 'rejected') return note(`rejected: ${message.code}`);
    if (message.type !== 'view') return;
    if (sent && message.ack === sent.moveId) {
      roundTripMs.push(performance.now() - sent.at);
      sent = null;
    }
    const view = message.view as SeatView;
    const moves = legalMoves(view);
    const choosing = view.phase === 'choosingContract' && view.deal?.chooser === view.seat;
    if (message.version === answered || !(choosing || (moves.yourTurn && !moves.mustPass))) return;
    answered = message.version;
    const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;
    // A person thinks for a while.
    void sleep(500 + Math.random() * 1500).then(() => {
      if (done) return;
      const base = { moveId: randomUUID(), version: message.version };
      sent = { moveId: base.moveId, at: performance.now() };
      if (choosing) send({ type: 'chooseContract', ...base, contract: pick(view.contractsLeft[view.seat]) });
      else if (moves.yourTurn) send({ type: 'playCard', ...base, card: pick(moves.legal) });
    });
  });
}

function percentile(samples: number[], share: number): number | undefined {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(share * sorted.length) - 1];
}

function summary(samples: number[]): string {
  const at = (share: number) => percentile(samples, share)?.toFixed(1);
  if (samples.length === 0) return 'no samples';
  return `n=${samples.length}  p50=${at(0.5)} ms  p95=${at(0.95)} ms  max=${at(1)} ms`;
}

console.log(`${games} solo games for ${seconds} s on Node ${process.versions.node}`);
try {
  for (let index = 0; index < games; index++) await player(index);
  await sleep(seconds * 1000);
} finally {
  done = true;
  for (const socket of sockets) socket.close();
  const exited = new Promise((resolve) => server.once('exit', resolve));
  if (server.kill('SIGTERM')) await exited;
  if (givenDir === undefined) rmSync(dataDir, { recursive: true, force: true });
}

console.log(`move received to every view sent (TR60):  ${summary(moveMs)}`);
console.log(`move sent to own view back, at the client: ${summary(roundTripMs)}`);
console.log(`computer's choice, including queueing:     ${summary(computerMs)}`);
console.log(`problems: ${problems.size === 0 ? 'none' : JSON.stringify(Object.fromEntries(problems))}`);
// TR60, and the same bound as the client sees it, which also covers time spent waiting to be read.
for (const [name, samples] of [['server', moveMs], ['round-trip', roundTripMs]] as const) {
  const p95 = percentile(samples, 0.95);
  if (p95 === undefined || p95 >= 100) {
    console.log(`FAILED: ${name} p95 is ${p95 === undefined ? 'missing' : `${p95.toFixed(1)} ms`}`);
    process.exitCode = 1;
  }
}
if (problems.size > 0) process.exitCode = 1;
