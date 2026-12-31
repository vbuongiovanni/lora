// The server process: node apps/server/src/main.ts
import { loadConfig } from './config.ts';
import { jsonLog } from './log.ts';
import { startServer } from './server.ts';
import { stopWithin } from './stop.ts';

try {
  const server = await startServer(loadConfig(process.env));
  const stop = (signal: string): void => {
    jsonLog('info', 'stopping', { signal });
    // TR40: tell everyone, save the clocks and exit.
    stopWithin(server.close, (code) => process.exit(code), jsonLog);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
} catch (error) {
  jsonLog('error', 'startFailed', { error: error instanceof Error ? error.message : 'unknown' });
  process.exit(1);
}
