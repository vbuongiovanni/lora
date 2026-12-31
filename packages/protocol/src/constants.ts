// Sizes, ranges and codes. Errors are codes only; the app turns them into Serbian or English.

/** Largest HTTP request body the server reads, in bytes. */
export const MAX_HTTP_BODY_BYTES = 4096;
/** Largest WebSocket message the server accepts from the app, in bytes. */
export const MAX_SOCKET_MESSAGE_BYTES = 4096;

/** TR28: the app pings this often. */
export const PING_INTERVAL_MS = 10_000;
/** TR28: after this much silence the seat counts as disconnected. */
export const SILENCE_MS = 25_000;
/** An unauthenticated socket is closed after this long. */
export const AUTH_TIMEOUT_MS = 5000;

/** TR24: 20 letters, without A, E, I, O, U and Y. */
export const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
/** N13: four letters, either case. */
export const CODE_PATTERN = /^[BCDFGHJKLMNPQRSTVWXZbcdfghjklmnpqrstvwxz]{4}$/;

/** Game time limits (N7, N9, N17), with the ranges in decisions.md. */
export const LIMIT_RANGES = {
  turnSeconds: { min: 10, max: 120, default: 30 },
  contractSeconds: { min: 30, max: 300, default: 120 },
  takeoverSeconds: { min: 60, max: 1800, default: 540 },
} as const;

/** HTTP header carrying the app's version on every /v1 call except GET /v1/config. */
export const APP_VERSION_HEADER = 'x-app-version';

/** WebSocket close codes. */
export const CLOSE = {
  goingAway: 1001,
  tooLarge: 1009,
  internal: 1011,
  unauthorized: 4001,
  updateRequired: 4002,
  notInGame: 4003,
  replaced: 4004,
  left: 4005,
  alreadyInGame: 4006,
  rateLimited: 4008,
  gameClosed: 4009,
  authTimeout: 4010,
  serverBusy: 4011,
} as const;

export const HTTP_ERRORS = [
  'invalidRequest',
  'unauthorized',
  'updateRequired',
  'alreadyInGame',
  'codeNotFound',
  'codeExpired',
  'gameFull',
  'gameStarted',
  'noCodeAvailable',
  /** The server holds as many games or connections as it takes; try later. */
  'serverBusy',
  'rateLimited',
  'saveFailed',
  'notFound',
  'methodNotAllowed',
  'payloadTooLarge',
  'serverClosing',
  'internal',
] as const;
export type HttpError = (typeof HTTP_ERRORS)[number];

/** Why a socket message was refused. The socket also uses the close codes above. */
export const REJECT_CODES = [
  'invalidMessage',
  'unauthorized',
  'updateRequired',
  'notInGame',
  'alreadyInGame',
  'notHost',
  'wrongPhase',
  'staleVersion',
  'notYourTurn',
  'contractUnavailable',
  'cardNotInHand',
  'illegalCard',
  'saveFailed',
  'rateLimited',
  'gameClosed',
  'serverBusy',
] as const;
export type RejectCode = (typeof REJECT_CODES)[number];
