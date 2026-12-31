// The real server in its own process, without the pauses, so that a test can kill it.
import { workerBrain } from '../src/brain.ts';
import { startServer } from '../src/server.ts';

await startServer({
  port: 0,
  host: '127.0.0.1',
  dataDir: process.env.DATA_DIR!,
  publicBaseUrl: 'https://lora.example',
  minAppVersion: '1.0.0',
  trustedProxies: [],
  brain: workerBrain({ config: { samples: 2, contractSamples: 2 } }),
  timing: { trickPauseMs: 0, dealPauseMs: 0, passPauseMs: 0, botMinMs: 5, botMaxMs: 10 },
});
