// Settings from the environment (TR43), checked at start.
import { isIP } from 'node:net';
import { versionStringSchema } from '@lora/protocol';
import { z } from 'zod';
import { DEFAULT_CAPACITY } from './games.ts';
import type { ServerOptions } from './server.ts';

const isProxy = (entry: string): boolean => {
  const [address = '', prefix, ...rest] = entry.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  return prefix === undefined || (/^\d{1,3}$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128));
};

const storeLink = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.url({ protocol: /^https$/ }).optional(),
);
const cap = (byDefault: number) =>
  z
    .string()
    .regex(/^[1-9]\d{0,6}$/)
    .default(String(byDefault))
    .transform(Number);

const environment = z.object({
  PORT: z
    .string()
    .regex(/^\d{1,5}$/)
    .default('8080')
    .transform(Number)
    .pipe(z.number().max(65535)),
  HOST: z.string().min(1).default('0.0.0.0'),
  /** Everything the server keeps lives here. */
  DATA_DIR: z.string().min(1),
  /** Where invitation links point, e.g. https://lora.example */
  PUBLIC_BASE_URL: z.url({ protocol: /^https?$/ }),
  MIN_APP_VERSION: versionStringSchema.default('0.0.0'),
  /**
   * Comma-separated addresses or CIDR ranges of the reverse proxy, or `none`. Required: behind an
   * unlisted proxy everyone would share one address and one set of limits.
   */
  TRUSTED_PROXY: z
    .string()
    .transform((list) => (list === 'none' ? [] : list.split(',').map((entry) => entry.trim())))
    .pipe(z.array(z.string().refine(isProxy, 'not `none`, an address or a CIDR range'))),
  APP_STORE_URL: storeLink,
  PLAY_STORE_URL: storeLink,
  MAX_LIVE_GAMES: cap(DEFAULT_CAPACITY.liveGames),
  MAX_LIVE_GAMES_PER_ADDRESS: cap(DEFAULT_CAPACITY.liveGamesPerAddress),
  MAX_SOCKETS: cap(DEFAULT_CAPACITY.sockets),
  MAX_SOCKETS_PER_ADDRESS: cap(DEFAULT_CAPACITY.socketsPerAddress),
});

export function loadConfig(env: Record<string, string | undefined>): ServerOptions {
  const parsed = environment.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid configuration. ${problems.join('; ')}`);
  }
  const value = parsed.data;
  return {
    port: value.PORT,
    host: value.HOST,
    dataDir: value.DATA_DIR,
    publicBaseUrl: value.PUBLIC_BASE_URL,
    minAppVersion: value.MIN_APP_VERSION,
    trustedProxies: value.TRUSTED_PROXY,
    storeLinks: {
      ...(value.APP_STORE_URL === undefined ? {} : { appStore: value.APP_STORE_URL }),
      ...(value.PLAY_STORE_URL === undefined ? {} : { playStore: value.PLAY_STORE_URL }),
    },
    capacity: {
      liveGames: value.MAX_LIVE_GAMES,
      liveGamesPerAddress: value.MAX_LIVE_GAMES_PER_ADDRESS,
      sockets: value.MAX_SOCKETS,
      socketsPerAddress: value.MAX_SOCKETS_PER_ADDRESS,
    },
  };
}
