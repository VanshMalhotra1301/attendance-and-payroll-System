import { randomBytes } from 'node:crypto';
import { defineConfig } from '@playwright/test';

const e2eSessionSecret =
  process.env.SESSION_SIGNING_SECRET && process.env.SESSION_SIGNING_SECRET.trim().length >= 32
    ? process.env.SESSION_SIGNING_SECRET.trim()
    : randomBytes(32).toString('hex');

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'on-first-retry',
    channel: 'msedge',
  },
  webServer: {
    command: 'npx next dev -p 3100',
    url: 'http://localhost:3100/api/v1/health',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ADAPTER_MODE: 'memory',
      NODE_ENV: 'development',
      SESSION_SIGNING_SECRET: e2eSessionSecret,
    },
  },
});
