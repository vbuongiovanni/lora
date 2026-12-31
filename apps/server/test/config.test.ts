import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

const env = { DATA_DIR: '/data', PUBLIC_BASE_URL: 'https://lora.example', TRUSTED_PROXY: 'none' };

describe('configuration', () => {
  it('requires TRUSTED_PROXY, with `none` to trust nobody', () => {
    expect(() => loadConfig({ ...env, TRUSTED_PROXY: undefined })).toThrow(/TRUSTED_PROXY/);
    expect(() => loadConfig({ ...env, TRUSTED_PROXY: '' })).toThrow(/TRUSTED_PROXY/);
    expect(() => loadConfig({ ...env, TRUSTED_PROXY: 'caddy' })).toThrow(/TRUSTED_PROXY/);
    expect(loadConfig(env).trustedProxies).toEqual([]);
    expect(loadConfig({ ...env, TRUSTED_PROXY: '172.16.0.0/12, ::1' }).trustedProxies).toEqual([
      '172.16.0.0/12',
      '::1',
    ]);
  });

  it('takes store links and capacity, with defaults for one small server', () => {
    expect(loadConfig(env)).toMatchObject({
      storeLinks: {},
      capacity: { liveGames: 150, liveGamesPerAddress: 20, sockets: 1000, socketsPerAddress: 40 },
    });
    const set = loadConfig({
      ...env,
      APP_STORE_URL: 'https://apps.apple.com/app/id1',
      PLAY_STORE_URL: 'https://play.google.com/store/apps/details?id=x',
      MAX_LIVE_GAMES: '10',
      MAX_LIVE_GAMES_PER_ADDRESS: '2',
      MAX_SOCKETS: '50',
      MAX_SOCKETS_PER_ADDRESS: '5',
    });
    expect(set.storeLinks).toEqual({
      appStore: 'https://apps.apple.com/app/id1',
      playStore: 'https://play.google.com/store/apps/details?id=x',
    });
    expect(set.capacity).toEqual({ liveGames: 10, liveGamesPerAddress: 2, sockets: 50, socketsPerAddress: 5 });
    expect(() => loadConfig({ ...env, APP_STORE_URL: 'javascript:alert(1)' })).toThrow(/APP_STORE_URL/);
    expect(() => loadConfig({ ...env, MAX_SOCKETS: '0' })).toThrow(/MAX_SOCKETS/);
  });
});
