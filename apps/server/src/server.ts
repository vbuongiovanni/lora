// Puts the parts together. Tests start it with their own clock, computer player and limits.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AUTH_TIMEOUT_MS, SILENCE_MS } from '@lora/protocol';
import { addressReader } from './address.ts';
import { workerBrain, type Brain } from './brain.ts';
import { systemClock, type Clock } from './clock.ts';
import { DEFAULT_CAPACITY, Games, type Capacity, type GamesDeps } from './games.ts';
import { httpHandler, type StoreLinks } from './http.ts';
import { errorFields, jsonLog, type Log } from './log.ts';
import { DEFAULT_RATES, type Rates } from './rate-limit.ts';
import { DEFAULT_TIMING, type Timing } from './settle.ts';
import { attachSockets, type SocketLimits } from './socket.ts';
import { sqliteStorage } from './sqlite.ts';
import type { Storage } from './storage.ts';

export interface ServerOptions {
  port: number;
  host: string;
  dataDir: string;
  publicBaseUrl: string;
  minAppVersion: string;
  /** Addresses or CIDR ranges whose X-Forwarded-For is believed. */
  trustedProxies: readonly string[];
  storeLinks?: StoreLinks;
  capacity?: Partial<Capacity>;
  clock?: Clock;
  brain?: Brain;
  storage?: Storage;
  log?: Log;
  timing?: Partial<Timing>;
  rates?: Partial<Rates>;
  sockets?: Partial<SocketLimits>;
  onSend?: GamesDeps['onSend'];
}

const SWEEP_MS = 60 * 60_000;
const WARN_EVERY_MS = 60_000;

export async function startServer(options: ServerOptions) {
  const log = options.log ?? jsonLog;
  const clock = options.clock ?? systemClock;
  const storage = options.storage ?? sqliteStorage(options.dataDir, log);
  const brain = options.brain ?? workerBrain();
  const timing = { ...DEFAULT_TIMING, ...options.timing };
  const rates = { ...DEFAULT_RATES, ...options.rates };
  const capacity = { ...DEFAULT_CAPACITY, ...options.capacity };
  let warnedAt = -Infinity;
  const address = addressReader(options.trustedProxies, (peer) => {
    if (clock.now() - warnedAt < WARN_EVERY_MS) return;
    warnedAt = clock.now();
    log('warn', 'untrustedForwardedFor', { peer });
  });
  let closing = false;
  const isClosing = () => closing;

  const games = new Games({
    storage,
    clock,
    brain,
    timing,
    capacity,
    log,
    publicBaseUrl: options.publicBaseUrl,
    onSend: options.onSend,
  });
  games.load();

  const shared = {
    games,
    storage,
    clock,
    log,
    rates,
    address,
    isClosing,
    minAppVersion: options.minAppVersion,
  };
  const server = createServer(
    httpHandler({ ...shared, publicBaseUrl: options.publicBaseUrl, storeLinks: options.storeLinks ?? {} }),
  );
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  const sockets = attachSockets({
    ...shared,
    server,
    capacity,
    limits: {
      authTimeoutMs: AUTH_TIMEOUT_MS,
      silenceMs: SILENCE_MS,
      maxBufferedBytes: 256 * 1024,
      ...options.sockets,
    },
  });

  let sweeper: unknown;
  const sweep = (): void => {
    try {
      games.sweep();
    } catch (error) {
      log('error', 'sweepFailed', errorFields(error));
    }
    sweeper = clock.setTimeout(sweep, SWEEP_MS);
  };
  sweep();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  log('info', 'listening', { port });

  let closed: Promise<void> | undefined;
  const shutDown = async (): Promise<void> => {
    closing = true;
    clock.clearTimeout(sweeper);
    const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
    games.shutdown(); // Saves the clocks and sends `closing`.
    await sockets.close();
    server.closeAllConnections();
    await stopped;
    await brain.close();
    storage.close();
    log('info', 'stopped');
  };

  return {
    port,
    games,
    close: (): Promise<void> => (closed ??= shutDown()),
  };
}

export type LoraServer = Awaited<ReturnType<typeof startServer>>;
