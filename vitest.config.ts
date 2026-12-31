import { defineConfig } from 'vitest/config';

// The random-game tests take a few seconds on a fast computer, and GitHub's runners are far slower.
// A test that hangs still fails, only later.
export default defineConfig({ test: { testTimeout: 60_000, hookTimeout: 60_000 } });
