// WSS /v1/games/{id}/socket. The first message authenticates (TR16); sizes, message rates and
// outgoing buffers are bounded; a silent socket counts as disconnected (TR28).
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { performance } from 'node:perf_hooks';
import {
  clientMessageSchema,
  CLOSE,
  gameIdSchema,
  MAX_SOCKET_MESSAGE_BYTES,
  type ClientMessage,
  type RejectCode,
  type ServerMessage,
} from '@lora/protocol';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { guestFor, isOlder } from './auth.ts';
import type { Clock } from './clock.ts';
import type { Capacity, Games, Peer } from './games.ts';
import { errorFields, type Log } from './log.ts';
import { messageBucket, RateLimiter, type Rates } from './rate-limit.ts';
import type { Storage } from './storage.ts';

export interface SocketLimits {
  authTimeoutMs: number;
  /** TR28: silence after which the seat is disconnected. */
  silenceMs: number;
  /** A client that falls further behind than this is dropped. */
  maxBufferedBytes: number;
}

export interface SocketDeps {
  server: Server;
  games: Games;
  storage: Storage;
  clock: Clock;
  log: Log;
  rates: Rates;
  limits: SocketLimits;
  capacity: Capacity;
  minAppVersion: string;
  address: (request: IncomingMessage) => string;
  isClosing: () => boolean;
}

interface Connection {
  peer: Peer;
  gameId: string;
  guestId: string | null;
  /** Closing or closed: it takes no more messages and no longer counts. */
  done: boolean;
  lastSeen: number;
  drop(): void;
}

const CLOSE_FOR: Partial<Record<RejectCode, number>> = {
  unauthorized: CLOSE.unauthorized,
  updateRequired: CLOSE.updateRequired,
  notInGame: CLOSE.notInGame,
  alreadyInGame: CLOSE.alreadyInGame,
  gameClosed: CLOSE.gameClosed,
  rateLimited: CLOSE.rateLimited,
  serverBusy: CLOSE.serverBusy,
  saveFailed: CLOSE.internal,
};

/** Sends, unless the client has stopped reading and too much is already waiting. */
export function sendBounded(
  ws: Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'send' | 'terminate'>,
  message: ServerMessage,
  maxBufferedBytes: number,
): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > maxBufferedBytes) ws.terminate();
  else ws.send(JSON.stringify(message));
}

function parse(data: RawData, isBinary: boolean): ClientMessage | null {
  if (isBinary) return null;
  try {
    // A parse error quotes the input, so it is never logged.
    return clientMessageSchema.parse(JSON.parse(String(data)));
  } catch {
    return null;
  }
}

export function attachSockets(deps: SocketDeps): { close(): Promise<void> } {
  const { server, games, storage, clock, log, rates, limits } = deps;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_SOCKET_MESSAGE_BYTES,
    perMessageDeflate: false,
  });
  const open = new Set<Connection>();
  const connects = new RateLimiter(rates.connections, () => clock.now());

  /** Whether one more authenticated socket fits. Replacing the guest's own takes no room. */
  const hasRoom = (gameId: string, guestId: string, address: string): boolean => {
    const others = [...open].filter((other) => other.guestId !== null && !other.done);
    if (others.some((other) => other.gameId === gameId && other.guestId === guestId)) return true;
    return (
      others.length < deps.capacity.sockets &&
      others.filter((other) => other.peer.address === address).length < deps.capacity.socketsPerAddress
    );
  };

  const accept = (ws: WebSocket, gameId: string, address: string): void => {
    const allow = messageBucket(rates.messages, () => clock.now());
    const peer: Peer = {
      address,
      send: (message) => sendBounded(ws, message, limits.maxBufferedBytes),
      close: (code) => {
        connection.done = true;
        ws.close(code);
      },
    };
    const connection: Connection = {
      peer,
      gameId,
      guestId: null,
      done: false,
      lastSeen: clock.now(),
      drop: () => {
        ended();
        ws.terminate();
      },
    };
    const refuse = (code: RejectCode): void => {
      peer.send({ type: 'rejected', code });
      peer.close(CLOSE_FOR[code] ?? CLOSE.internal);
    };
    const authTimer = clock.setTimeout(() => {
      if (connection.guestId === null) peer.close(CLOSE.authTimeout);
    }, limits.authTimeoutMs);

    const ended = (): void => {
      clock.clearTimeout(authTimer);
      if (!open.delete(connection)) return;
      connection.done = true;
      if (connection.guestId !== null) games.disconnect(gameId, connection.guestId, peer);
    };

    const receive = (data: RawData, isBinary: boolean): void => {
      const receivedAt = performance.now();
      if (connection.done) return;
      if (!allow()) return refuse('rateLimited');
      const message = parse(data, isBinary);
      if (connection.guestId === null) {
        if (message?.type !== 'auth') return refuse('unauthorized');
        if (isOlder(message.appVersion, deps.minAppVersion)) return refuse('updateRequired');
        const guest = guestFor(storage, message.token, clock.now());
        if (!guest) return refuse('unauthorized');
        if (!hasRoom(gameId, guest.id, address)) return refuse('serverBusy');
        connection.lastSeen = clock.now();
        const failed = games.connect(gameId, guest, peer);
        if (failed) return refuse(failed);
        connection.guestId = guest.id;
        clock.clearTimeout(authTimer);
        return;
      }
      connection.lastSeen = clock.now();
      if (message === null) return peer.send({ type: 'rejected', code: 'invalidMessage' });
      if (message.type === 'ping') return peer.send({ type: 'pong' });
      games.handle(gameId, connection.guestId, peer, message, receivedAt);
    };

    open.add(connection);
    ws.on('message', (data, isBinary) => {
      try {
        receive(data, isBinary);
      } catch (error) {
        log('error', 'messageFailed', { gameId, ...errorFields(error) });
        peer.close(CLOSE.internal);
      }
    });
    ws.on('close', () => {
      try {
        ended();
      } catch (error) {
        log('error', 'disconnectFailed', { gameId, ...errorFields(error) });
      }
    });
    // ws answers ping frames by itself, so they count towards the same limits.
    ws.on('ping', () => {
      if (!allow() || ws.bufferedAmount > limits.maxBufferedBytes) ws.terminate();
    });
    // Oversized or broken frames: ws closes the socket itself.
    ws.on('error', () => {});
  };

  const reject = (socket: Duplex, status: string): void => {
    // Once the answer is out, do not wait for the other side to close.
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () =>
      socket.destroy(),
    );
  };

  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => {});
    if (deps.isClosing()) return reject(socket, '503 Service Unavailable');
    const address = deps.address(request);
    if (connects.take(address) > 0) return reject(socket, '429 Too Many Requests');
    const path = (request.url ?? '').split('?')[0] ?? '';
    const gameId = gameIdSchema.safeParse(/^\/v1\/games\/([^/]+)\/socket$/.exec(path)?.[1]);
    if (!gameId.success) return reject(socket, '404 Not Found');
    wss.handleUpgrade(request, socket, head, (ws) => accept(ws, gameId.data, address));
  });

  // TR28: drop sockets that have gone quiet.
  const every = Math.ceil(limits.silenceMs / 5);
  let sweeper: unknown;
  const sweep = (): void => {
    const quietSince = clock.now() - limits.silenceMs;
    for (const connection of [...open]) {
      if (connection.guestId === null || connection.lastSeen > quietSince) continue;
      try {
        connection.drop();
      } catch (error) {
        log('error', 'disconnectFailed', { gameId: connection.gameId, ...errorFields(error) });
      }
    }
    sweeper = clock.setTimeout(sweep, every);
  };
  sweeper = clock.setTimeout(sweep, every);

  return {
    /** Waits briefly for the closing handshakes, then cuts what is left. */
    async close() {
      clock.clearTimeout(sweeper);
      const clients = [...wss.clients];
      for (const client of clients) client.close(CLOSE.goingAway);
      await Promise.race([
        Promise.all(
          clients.map((client) =>
            client.readyState === WebSocket.CLOSED
              ? null
              : new Promise((resolve) => client.once('close', resolve)),
          ),
        ),
        new Promise((resolve) => setTimeout(resolve, 1000).unref()),
      ]);
      for (const client of clients) client.terminate();
      wss.close();
    },
  };
}
