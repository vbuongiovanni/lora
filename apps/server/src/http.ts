// The HTTP endpoints of the Protocol table, plus GET /healthz.
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  APP_VERSION_HEADER,
  CODE_PATTERN,
  createGameRequestSchema,
  createGuestRequestSchema,
  joinGameRequestSchema,
  MAX_HTTP_BODY_BYTES,
  tokenSchema,
  versionStringSchema,
  type ErrorResponse,
  type GameEntryResponse,
  type HttpError,
} from '@lora/protocol';
import type { z } from 'zod';
import { guestFor, isOlder, newGuest } from './auth.ts';
import type { Clock } from './clock.ts';
import type { EntryResult, Games } from './games.ts';
import { errorFields, type Log } from './log.ts';
import { inviteUrl } from './messages.ts';
import { AddressLimiter, RateLimiter, type Rates } from './rate-limit.ts';
import type { Guest, Storage } from './storage.ts';

/** Shown on the invitation page when set. */
export interface StoreLinks {
  appStore?: string;
  playStore?: string;
}

export interface HttpDeps {
  games: Games;
  storage: Storage;
  clock: Clock;
  log: Log;
  rates: Rates;
  publicBaseUrl: string;
  minAppVersion: string;
  storeLinks: StoreLinks;
  address: (request: IncomingMessage) => string;
  isClosing: () => boolean;
}

const STATUS: Record<HttpError, number> = {
  invalidRequest: 400,
  unauthorized: 401,
  updateRequired: 426,
  alreadyInGame: 409,
  codeNotFound: 404,
  codeExpired: 410,
  gameFull: 409,
  gameStarted: 409,
  noCodeAvailable: 503,
  serverBusy: 503,
  rateLimited: 429,
  saveFailed: 500,
  notFound: 404,
  methodNotAllowed: 405,
  payloadTooLarge: 413,
  serverClosing: 503,
  internal: 500,
};

class Refusal extends Error {
  readonly body: ErrorResponse;

  constructor(error: HttpError, extra: Omit<ErrorResponse, 'error'> = {}) {
    super(error);
    this.body = { error, ...extra };
  }
}

function send(response: ServerResponse, status: number, type: string, body: string, headers = {}): void {
  if (response.headersSent || response.destroyed) return;
  response.writeHead(status, {
    'content-type': type,
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  response.end(body);
}

const sendJson = (response: ServerResponse, status: number, body: unknown, headers = {}): void =>
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(body), headers);

async function readBody<T>(request: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  if (Number(request.headers['content-length']) > MAX_HTTP_BODY_BYTES) throw new Refusal('payloadTooLarge');
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_HTTP_BODY_BYTES) throw new Refusal('payloadTooLarge');
    chunks.push(chunk as Buffer);
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Refusal('invalidRequest');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Refusal('invalidRequest');
  return parsed.data;
}

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** TR32: shows the code to someone without the app. It looks nothing up, so it tells a guesser nothing. */
function invitationPage(code: string, stores: StoreLinks): string {
  const link = (url: string | undefined, name: string) =>
    url === undefined ? '' : `<p><a href="${escapeHtml(url)}">${name}</a></p>\n`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Lora</title></head>
<body>
<h1>Lora</h1>
<p lang="sr-Latn">Otvorite aplikaciju Lora i unesite kod:</p>
<p lang="en">Open the Lora app and enter this code:</p>
<p style="font-size:3em;letter-spacing:0.2em">${escapeHtml(code)}</p>
${link(stores.appStore, 'App Store')}${link(stores.playStore, 'Google Play')}</body>
</html>
`;
}

export function httpHandler(deps: HttpDeps): (request: IncomingMessage, response: ServerResponse) => void {
  const { games, storage, clock, rates } = deps;
  const now = () => clock.now();
  const limiter = {
    requests: new RateLimiter(rates.requests, now),
    guests: new AddressLimiter(rates.guests, now),
    gamesPerGuest: new RateLimiter(rates.gamesPerGuest, now),
    gamesPerAddress: new AddressLimiter(rates.gamesPerAddress, now),
    wrongByGuest: new RateLimiter(rates.wrongCodes, now),
    wrongByAddress: new AddressLimiter(rates.wrongCodes, now),
    wrongOverall: new RateLimiter(rates.wrongCodesGlobal, now),
  };

  const countWrongCode = (guestId: string, address: string): void => {
    limiter.wrongByGuest.record(guestId);
    limiter.wrongByAddress.record(address);
    if (limiter.wrongOverall.take('all') === 0 && limiter.wrongOverall.retryAfterMs('all') > 0) {
      deps.log('warn', 'manyWrongCodes', { ...rates.wrongCodesGlobal });
    }
  };

  const wait = (ms: number): void => {
    if (ms > 0) throw new Refusal('rateLimited', { retryAfterSeconds: Math.ceil(ms / 1000) });
  };

  const guestOf = (request: IncomingMessage): Guest => {
    const token = tokenSchema.safeParse(/^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1]);
    const guest = token.success ? guestFor(storage, token.data, now()) : undefined;
    if (!guest) throw new Refusal('unauthorized');
    return guest;
  };

  const rename = (guest: Guest, name: string | undefined): Guest => {
    if (name === undefined || name === guest.name) return guest;
    const renamed = { ...guest, name };
    storage.updateGuest(renamed);
    return renamed;
  };

  const entry = (result: EntryResult): GameEntryResponse => {
    if (!result.ok) {
      throw new Refusal(result.error, result.gameId === undefined ? {} : { gameId: result.gameId });
    }
    const { record, seat } = result;
    return {
      gameId: record.id,
      code: record.code,
      inviteUrl: inviteUrl(deps.publicBaseUrl, record.code),
      seat,
      status: record.status === 'lobby' ? 'lobby' : 'playing',
    };
  };

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = (request.url ?? '/').split('?')[0] ?? '/';
    const only = (method: string): void => {
      if (request.method !== method) throw new Refusal('methodNotAllowed');
    };
    if (path === '/healthz') {
      only('GET');
      return sendJson(response, 200, { ok: true });
    }
    if (deps.isClosing()) throw new Refusal('serverClosing');
    const address = deps.address(request);
    wait(limiter.requests.take(address));

    if (path.startsWith('/j/')) {
      only('GET');
      const code = path.slice(3);
      if (!CODE_PATTERN.test(code)) throw new Refusal('notFound');
      return send(response, 200, 'text/html; charset=utf-8', invitationPage(code.toUpperCase(), deps.storeLinks), {
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        'referrer-policy': 'no-referrer',
      });
    }
    if (path === '/v1/config') {
      only('GET');
      return sendJson(response, 200, { minAppVersion: deps.minAppVersion });
    }
    if (!['/v1/guests', '/v1/games', '/v1/games/join', '/v1/me/game'].includes(path)) {
      throw new Refusal('notFound');
    }
    only(path === '/v1/me/game' ? 'GET' : 'POST');

    // TR85: an app too old for this server is told to update.
    const version = versionStringSchema.safeParse(request.headers[APP_VERSION_HEADER]);
    if (!version.success || isOlder(version.data, deps.minAppVersion)) throw new Refusal('updateRequired');

    if (path === '/v1/guests') {
      wait(limiter.guests.take(address));
      const body = await readBody(request, createGuestRequestSchema);
      const token = newGuest(storage, body.name, body.language ?? 'en', now());
      return sendJson(response, 201, { token });
    }

    const guest = guestOf(request);
    if (path === '/v1/me/game') {
      const mine = games.myGame(guest.id);
      return sendJson(response, 200, {
        game: mine && {
          gameId: mine.record.id,
          code: mine.record.code,
          seat: mine.seat,
          status: mine.record.status,
          left: mine.left,
        },
      });
    }
    if (path === '/v1/games') {
      const body = await readBody(request, createGameRequestSchema);
      wait(Math.max(limiter.gamesPerGuest.retryAfterMs(guest.id), limiter.gamesPerAddress.retryAfterMs(address)));
      limiter.gamesPerGuest.record(guest.id);
      limiter.gamesPerAddress.record(address);
      return sendJson(response, 201, entry(games.create(rename(guest, body.name), body, address)));
    }
    const body = await readBody(request, joinGameRequestSchema);
    // TR33: after 10 codes that gave no seat, wait.
    wait(Math.max(limiter.wrongByGuest.retryAfterMs(guest.id), limiter.wrongByAddress.retryAfterMs(address)));
    const result = games.join(rename(guest, body.name), body.code);
    if (!result.ok && ['codeNotFound', 'codeExpired', 'gameFull', 'gameStarted'].includes(result.error)) {
      countWrongCode(guest.id, address);
    }
    return sendJson(response, 200, entry(result));
  }

  return (request, response) => {
    route(request, response).catch((error: unknown) => {
      if (error instanceof Refusal) {
        const { retryAfterSeconds } = error.body;
        // A body that was refused unread would otherwise be taken for the next request.
        const headers = {
          ...(retryAfterSeconds === undefined ? {} : { 'retry-after': retryAfterSeconds }),
          ...(request.complete ? {} : { connection: 'close' }),
        };
        return sendJson(response, STATUS[error.body.error], error.body, headers);
      }
      // The request path is not logged: it can hold a join code (TR35).
      deps.log('error', 'requestFailed', errorFields(error));
      sendJson(response, 500, { error: 'internal' });
    });
  };
}
