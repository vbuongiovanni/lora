// A real server on a free 127.0.0.1 port, real HTTP and WebSocket clients, a fake clock.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  APP_VERSION_HEADER,
  serverMessageSchema,
  type ClientMessage,
  type LobbyMessage,
  type ServerMessage,
  type ViewMessage,
} from '@lora/protocol';
import { legalMoves, type SeatView } from '@lora/rules';
import { afterEach, expect } from 'vitest';
import { WebSocket } from 'ws';
import type { Brain } from '../src/brain.ts';
import type { Clock } from '../src/clock.ts';
import type { LogFields } from '../src/log.ts';
import type { Rates } from '../src/rate-limit.ts';
import { startServer, type LoraServer, type ServerOptions } from '../src/server.ts';
import { sqliteStorage } from '../src/sqlite.ts';
import type { Storage } from '../src/storage.ts';

export const APP_VERSION = '1.0.0';

export const tempDir = (): string => mkdtempSync(join(tmpdir(), 'lora-server-'));

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
export const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits, in real time, until `condition` holds. */
export async function until(condition: () => boolean, what = 'condition', timeoutMs = 30_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await delay(2);
  }
}

export class FakeClock implements Clock {
  private time = Date.UTC(2027, 0, 1);
  private nextId = 0;
  private readonly tasks = new Map<number, { at: number; run: () => void }>();

  now(): number {
    return this.time;
  }

  setTimeout(run: () => void, delayMs: number): number {
    this.tasks.set(++this.nextId, { at: this.time + Math.max(0, delayMs), run });
    return this.nextId;
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  /** Runs everything that falls due, in order. */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      let next: [number, { at: number; run: () => void }] | undefined;
      for (const entry of this.tasks) {
        if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry;
      }
      if (!next) break;
      this.tasks.delete(next[0]);
      this.time = Math.max(this.time, next[1].at);
      next[1].run();
      await tick(); // Lets a computer's answer arrive.
    }
    this.time = end;
    await tick();
  }
}

/** A computer player that answers at once with its first legal choice. */
export const instantBrain: Brain = {
  decide(task) {
    if (task.kind === 'contract') return Promise.resolve(task.input.available[0]);
    const { hand, trick } = task.input;
    const led = trick[0];
    const follow = led === undefined ? [] : hand.filter((card) => card >> 3 === led.card >> 3);
    // In Lora this may be illegal, and the server then picks a legal card itself.
    return Promise.resolve((follow.length > 0 ? follow : hand)[0]);
  },
  close: () => Promise.resolve(),
};

export const NO_DELAYS = { trickPauseMs: 0, dealPauseMs: 0, passPauseMs: 0, botMinMs: 0, botMaxMs: 0 };

const unlimited = { limit: 1_000_000, windowMs: 60_000 };
export const NO_RATE_LIMITS: Rates = {
  requests: unlimited,
  guests: unlimited,
  gamesPerGuest: unlimited,
  gamesPerAddress: unlimited,
  wrongCodes: unlimited,
  wrongCodesGlobal: unlimited,
  connections: unlimited,
  messages: unlimited,
};

export interface LogLine {
  event: string;
  fields: LogFields;
}

export interface TestServer {
  server: LoraServer;
  url: string;
  dataDir: string;
  logs: LogLine[];
}

const running: { close(): unknown }[] = [];
afterEach(async () => {
  for (const item of running.splice(0).reverse()) await item.close();
});

export async function start(options: Partial<ServerOptions> = {}): Promise<TestServer> {
  const logs: LogLine[] = [];
  const dataDir = options.dataDir ?? tempDir();
  const server = await startServer({
    port: 0,
    host: '127.0.0.1',
    dataDir,
    publicBaseUrl: 'https://lora.example',
    minAppVersion: '1.0.0',
    trustedProxies: [],
    brain: instantBrain,
    rates: NO_RATE_LIMITS,
    log: (_level, event, fields = {}) => logs.push({ event, fields }),
    ...options,
  });
  running.push(server);
  return { server, url: `http://127.0.0.1:${server.port}`, dataDir, logs };
}

/** A fake clock under which connected clients are not dropped for being quiet. */
export async function startWithClock(options: Partial<ServerOptions> = {}): Promise<TestServer & { clock: FakeClock }> {
  const clock = new FakeClock();
  const test = await start({
    clock,
    sockets: { silenceMs: 1e12 },
    timing: { botMinMs: 2000, botMaxMs: 2000 },
    ...options,
  });
  return { ...test, clock };
}

export interface ApiOptions {
  method?: string;
  token?: string | undefined;
  body?: unknown;
  version?: string | null;
  headers?: Record<string, string>;
}

export async function api(url: string, path: string, options: ApiOptions = {}) {
  const { token, body, version = APP_VERSION } = options;
  const response = await fetch(`${url}${path}`, {
    method: options.method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(version === null ? {} : { [APP_VERSION_HEADER]: version }),
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      connection: 'close',
      ...options.headers,
    },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const text = await response.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: response.status, body: json, text, headers: response.headers };
}

export interface Entry {
  gameId: string;
  code: string;
  seat: number;
  status: string;
  inviteUrl: string;
}

export type State = LobbyMessage | ViewMessage;

/** The leak test turns this off, to send what the protocol does not allow. */
export const client = { strict: true };

let moveNumber = 0;
export const newMoveId = (): string => `move-${process.pid}-${++moveNumber}`;

/** One guest with, at most, one socket. Every message received is checked against the protocol. */
export class Player {
  readonly url: string;
  readonly token: string;
  socket: WebSocket | null = null;
  /** Everything received on any of this player's sockets. */
  readonly inbox: ServerMessage[] = [];
  closeCode: number | null = null;
  onMessage: ((message: ServerMessage) => void) | null = null;
  private read = 0;

  private constructor(url: string, token: string) {
    this.url = url;
    this.token = token;
  }

  static async create(test: { url: string }, name: string, headers: Record<string, string> = {}): Promise<Player> {
    const response = await api(test.url, '/v1/guests', { body: { name }, headers });
    expect(response.status).toBe(201);
    return new Player(test.url, response.body.token);
  }

  api(path: string, options: ApiOptions = {}) {
    return api(this.url, path, { token: this.token, ...options });
  }

  async createGame(body: object = {}): Promise<Entry> {
    const response = await this.api('/v1/games', { body });
    expect(response.body).toMatchObject({ seat: 0, status: 'lobby' });
    return response.body;
  }

  async join(code: string): Promise<Entry> {
    const response = await this.api('/v1/games/join', { body: { code } });
    expect(response.status).toBe(200);
    return response.body;
  }

  /** Opens the socket without authenticating. */
  async open(gameId: string, headers: Record<string, string> = {}): Promise<WebSocket> {
    const socket = new WebSocket(`${this.url.replace('http', 'ws')}/v1/games/${gameId}/socket`, { headers });
    this.socket = socket;
    this.closeCode = null;
    socket.on('message', (data) => {
      const raw = JSON.parse(String(data));
      const message = serverMessageSchema.parse(raw);
      if (client.strict) expect(raw).toEqual(message); // Nothing beyond the schema.
      this.inbox.push(message);
      this.onMessage?.(message);
    });
    socket.on('close', (code) => {
      if (this.socket === socket) this.closeCode = code;
    });
    socket.on('error', () => {});
    await new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    });
    return socket;
  }

  /** Connects, authenticates and returns the first lobby or view. */
  async connect(gameId: string, headers: Record<string, string> = {}): Promise<State> {
    this.read = this.inbox.length;
    await this.open(gameId, headers);
    this.send({ type: 'auth', token: this.token, appVersion: APP_VERSION });
    return this.next((m): m is State => m.type === 'lobby' || m.type === 'view');
  }

  /** Sends; `next` then looks only at what arrives afterwards. */
  send(message: ClientMessage | object | string): void {
    this.read = this.inbox.length;
    this.socket!.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  /** The next unread message that matches; those before it are skipped. */
  async next<T extends ServerMessage = ServerMessage>(
    matches: ((message: ServerMessage) => message is T) | ((message: ServerMessage) => boolean) = () => true,
  ): Promise<T> {
    let found: ServerMessage | undefined;
    await until(() => {
      while (this.read < this.inbox.length && !found) {
        const message = this.inbox[this.read++]!;
        if (matches(message)) found = message;
      }
      return found !== undefined;
    }, 'a message');
    return found as T;
  }

  nextView(matches: (message: ViewMessage) => boolean = () => true): Promise<ViewMessage> {
    return this.next((m): m is ViewMessage => m.type === 'view' && matches(m));
  }

  /** The newest view received. */
  get view(): ViewMessage {
    const view = this.inbox.findLast((message): message is ViewMessage => message.type === 'view');
    if (!view) throw new Error('no view yet');
    return view;
  }

  /** Round trip: the server has handled everything sent before. */
  async sync(): Promise<void> {
    const from = this.inbox.length;
    this.socket!.send(JSON.stringify({ type: 'ping' }));
    await until(() => this.inbox.slice(from).some((message) => message.type === 'pong'), 'pong');
  }

  async closed(): Promise<number> {
    await until(() => this.closeCode !== null, 'the socket to close');
    return this.closeCode!;
  }

  async disconnect(): Promise<void> {
    this.socket?.close();
    await this.closed();
  }
}

export function isMyTurn(view: SeatView): boolean {
  if (view.phase === 'choosingContract') return view.deal?.chooser === view.seat;
  const moves = legalMoves(view);
  return moves.yourTurn && !moves.mustPass;
}

/** The move for a view in which it is this player's turn. */
export function moveFor(message: ViewMessage, pick: (count: number) => number = () => 0): ClientMessage {
  const view = message.view as SeatView;
  const base = { moveId: newMoveId(), version: message.version };
  if (view.phase === 'choosingContract') {
    const left = view.contractsLeft[view.seat];
    return { type: 'chooseContract', ...base, contract: left[pick(left.length)]! };
  }
  const moves = legalMoves(view);
  if (!moves.yourTurn) throw new Error('not this player’s turn');
  return { type: 'playCard', ...base, card: moves.legal[pick(moves.legal.length)]! };
}

/** Guests in one lobby, all connected; the first created it. */
export async function lobby(test: { url: string }, people: number, body: object = {}) {
  const players: Player[] = [];
  for (let i = 0; i < people; i++) players.push(await Player.create(test, `Player ${i}`));
  const [host, ...others] = players;
  const game = await host!.createGame(body);
  await host!.connect(game.gameId);
  for (const other of others) {
    await other.join(game.code);
    await other.connect(game.gameId);
  }
  return { players, host: host!, game };
}

/** A started game in which every player has the first view. */
export async function started(test: { url: string }, people: number, body: object = {}) {
  const table = await lobby(test, people, body);
  table.host.send({ type: 'start' });
  for (const player of table.players) await player.nextView();
  return table;
}

/** Sends the move of whoever's turn it is, and returns once everyone has seen the result. */
export async function playOne(players: Player[]): Promise<Player> {
  let mover: Player | undefined;
  await until(() => (mover = players.find((player) => isMyTurn(player.view.view as SeatView))) !== undefined, 'a turn');
  const before = mover!.view.version;
  mover!.send(moveFor(mover!.view));
  await until(() => players.every((player) => player.view.version > before), 'the move to arrive');
  return mover!;
}

/** True if a message as sent equals what the schema allows. */
export const matchesSchema = (message: ServerMessage): boolean => {
  const raw: unknown = JSON.parse(JSON.stringify(message));
  return isDeepStrictEqual(serverMessageSchema.parse(raw), raw);
};

/** Real storage whose writes can be made to fail. */
export function breakableStorage(dataDir: string) {
  const real = sqliteStorage(dataDir, () => {});
  const broken = { on: false };
  const failing =
    <A extends unknown[], R>(write: (...args: A) => R) =>
    (...args: A): R => {
      if (broken.on) throw new Error('disk full');
      return write(...args);
    };
  const storage: Storage = {
    ...real,
    insertGame: failing(real.insertGame),
    saveGame: failing(real.saveGame),
    saveGames: failing(real.saveGames),
    deleteGame: failing(real.deleteGame),
  };
  return { storage, broken };
}

/** A computer player that answers only when told to, with its first legal choice unless given one. */
export function heldBrain() {
  const asked: ((choice?: unknown) => void)[] = [];
  const brain: Brain = {
    decide: (task) =>
      new Promise((resolve) =>
        asked.push((choice) => resolve(choice === undefined ? instantBrain.decide(task) : choice)),
      ),
    close: () => Promise.resolve(),
  };
  return { brain, asked };
}

/** Makes the players answer every turn of theirs, so that a whole game plays out. */
export function autoPlay(players: Player[]): void {
  for (const player of players) {
    let answered = -1;
    player.onMessage = (message) => {
      if (message.type !== 'view' || message.version === answered || !isMyTurn(message.view as SeatView)) return;
      answered = message.version;
      player.send(moveFor(message, (count) => Math.floor(Math.random() * count)));
    };
  }
}
