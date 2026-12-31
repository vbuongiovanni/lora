// A person with the app, talking to the server through Caddy over TLS and WebSocket.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request } from 'node:https';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  APP_VERSION_HEADER,
  PING_INTERVAL_MS,
  serverMessageSchema,
  type ClientMessage,
  type ServerMessage,
  type ViewMessage,
} from '@lora/protocol';
import { legalMoves, type SeatView } from '@lora/rules';
import { WebSocket } from 'ws';

/** Where one stack answers, and the certificate authority Caddy made for it. */
export interface Site {
  port: number;
  ca: string;
}

const APP_VERSION = '1.0.0';
// The stack listens on 127.0.0.1 only, under the name its certificate is for.
const tls = (site: Site) => ({ ca: site.ca, servername: 'localhost', headers: { host: `localhost:${site.port}` } });

export interface Reply {
  status: number;
  text: string;
  body: any;
}

export function https(site: Site, path: string, options: { body?: unknown; token?: string } = {}): Promise<Reply> {
  const { body, token } = options;
  const { headers, ...security } = tls(site);
  return new Promise((resolve, reject) => {
    const call = request(
      {
        host: '127.0.0.1',
        port: site.port,
        path,
        method: body === undefined ? 'GET' : 'POST',
        ...security,
        headers: {
          ...headers,
          [APP_VERSION_HEADER]: APP_VERSION,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        timeout: 30_000,
        agent: false,
      },
      (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = undefined;
          }
          resolve({ status: response.statusCode ?? 0, text, body: parsed });
        });
        response.on('error', reject);
      },
    );
    call.on('timeout', () => call.destroy(new Error(`no answer from ${path}`)));
    call.on('error', reject);
    call.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

export async function until(what: string, condition: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await condition())) {
    assert(Date.now() < end, `timed out waiting for ${what}`);
    await sleep(25);
  }
}

export class Player {
  readonly token: string;
  private readonly site: Site;
  private socket: WebSocket | null = null;
  private pings: NodeJS.Timeout | undefined;
  /** Everything from the current socket. */
  inbox: ServerMessage[] = [];
  /** Set once the current socket has closed. */
  closeCode: number | null = null;
  onMessage: ((message: ServerMessage) => void) | null = null;

  private constructor(site: Site, token: string) {
    this.site = site;
    this.token = token;
  }

  static async create(site: Site, name: string): Promise<Player> {
    const reply = await https(site, '/v1/guests', { body: { name } });
    assert.equal(reply.status, 201, `creating a guest: ${reply.text}`);
    return new Player(site, reply.body.token);
  }

  async post(path: string, body: object): Promise<any> {
    const reply = await https(this.site, path, { body, token: this.token });
    assert(reply.status === 200 || reply.status === 201, `${path}: ${reply.status} ${reply.text}`);
    return reply.body;
  }

  /** Opens a socket and authenticates; false if the server could not be reached. */
  async connect(gameId: string): Promise<boolean> {
    this.drop();
    const inbox: ServerMessage[] = [];
    this.inbox = inbox;
    this.closeCode = null;
    const socket = new WebSocket(`wss://127.0.0.1:${this.site.port}/v1/games/${gameId}/socket`, {
      ...tls(this.site),
      handshakeTimeout: 5000,
    });
    this.socket = socket;
    socket.on('error', () => {});
    socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token: this.token, appVersion: APP_VERSION })));
    socket.on('message', (data) => {
      const message = serverMessageSchema.parse(JSON.parse(String(data)));
      inbox.push(message);
      if (this.socket === socket) this.onMessage?.(message);
    });
    socket.on('close', (code) => {
      if (this.socket !== socket) return;
      clearInterval(this.pings);
      this.closeCode = code;
    });
    this.pings = setInterval(() => this.send({ type: 'ping' }), PING_INTERVAL_MS);
    await until(
      'the server to answer on the socket',
      () => this.closeCode !== null || inbox.some((m) => m.type === 'view' || m.type === 'lobby'),
      15_000,
    );
    return this.closeCode === null;
  }

  /** Tries again, as the app does (TR41), until the game is on screen. */
  async reconnect(gameId: string, ms = 30_000): Promise<void> {
    const end = Date.now() + ms;
    let wait = 200;
    while (!(await this.connect(gameId))) {
      assert(Date.now() < end, 'could not reconnect');
      await sleep(wait + Math.random() * wait);
      wait = Math.min(wait * 2, 2000);
    }
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  drop(): void {
    clearInterval(this.pings);
    const old = this.socket;
    this.socket = null;
    old?.terminate();
  }

  get latest(): ViewMessage | undefined {
    return this.inbox.findLast((message): message is ViewMessage => message.type === 'view');
  }

  get view(): SeatView {
    assert(this.latest, 'no view yet');
    return this.latest.view as SeatView;
  }
}

export function isTurn(view: SeatView): boolean {
  if (view.phase === 'choosingContract') return view.deal?.chooser === view.seat;
  const moves = legalMoves(view);
  return moves.yourTurn && !moves.mustPass;
}

export function moveFor(message: ViewMessage, pick: (count: number) => number = () => 0): ClientMessage {
  const view = message.view as SeatView;
  const base = { moveId: randomUUID(), version: message.version };
  if (view.phase === 'choosingContract') {
    const left = view.contractsLeft[view.seat];
    return { type: 'chooseContract', ...base, contract: left[pick(left.length)]! };
  }
  const moves = legalMoves(view);
  assert(moves.yourTurn, 'not this player’s turn');
  return { type: 'playCard', ...base, card: moves.legal[pick(moves.legal.length)]! };
}

export interface Table {
  players: Player[];
  gameId: string;
  code: string;
}

/** A started game of four people, so that nothing moves unless the test moves it. */
export async function startTable(site: Site, people: number, turnSeconds = 120): Promise<Table> {
  const players: Player[] = [];
  for (let i = 0; i < people; i++) players.push(await Player.create(site, `Player ${i + 1}`));
  const [host, ...others] = players;
  // The longest clocks allowed, so that no timer moves while the test is busy elsewhere.
  const limits = { turnSeconds, contractSeconds: 300, takeoverSeconds: 1800 };
  const game = await host!.post('/v1/games', { limits });
  assert(await host!.connect(game.gameId));
  for (const other of others) {
    await other.post('/v1/games/join', { code: game.code });
    assert(await other.connect(game.gameId));
  }
  host!.send({ type: 'start' });
  await until('the deal', () => players.every((player) => player.latest !== undefined));
  return { players, gameId: game.gameId, code: game.code };
}

export interface SentMove {
  player: Player;
  move: ClientMessage & { moveId: string };
}

/** The player whose turn it is moves, and everyone sees it. */
export async function playOne({ players }: Table): Promise<SentMove> {
  let mover: Player | undefined;
  await until('someone’s turn', () => (mover = players.find((player) => isTurn(player.view))) !== undefined);
  const before = mover!.latest!.version;
  const move = moveFor(mover!.latest!) as SentMove['move'];
  mover!.send(move);
  await until('everyone to see the move', () => players.every((player) => (player.latest?.version ?? 0) > before));
  return { player: mover!, move };
}

/** Answers every turn after a moment's thought, so that the game goes on by itself. */
export function autoPlay(player: Player, thinkMs: () => number, onMove: () => void = () => {}): () => void {
  let answered = -1;
  let stopped = false;
  const answer = () => {
    const message = player.latest;
    if (!message || message.version === answered || !isTurn(player.view)) return;
    answered = message.version;
    void sleep(thinkMs()).then(() => {
      if (stopped) return;
      onMove();
      player.send(moveFor(message, (count) => Math.floor(Math.random() * count)));
    });
  };
  player.onMessage = (message) => {
    if (message.type === 'view') answer();
  };
  answer();
  return () => {
    stopped = true;
  };
}

/** What each player sees of the game: hands, tricks, contracts and scores. */
export const seen = ({ players }: Table) => players.map((player) => structuredClone(player.view));
