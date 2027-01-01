import path from 'node:path';

import { defineConfig } from '@playwright/test';

import { FAKE_TINYBIRD_URL } from './testing/browser/paste-in-dashboard';

const WORKER_URL = 'http://localhost:3104';
const ENV_FILE = path.join(
  import.meta.dirname,
  'acceptance/dashboard-worker/worker.env'
);

export default defineConfig({
  testDir: 'acceptance/dashboard-worker',
  testMatch: ['**/*.spec.ts'],
  reporter: 'list',
  timeout: 60_000,
  use: { baseURL: WORKER_URL, browserName: 'chromium' },
  webServer: [
    {
      command: 'pnpm exec tsx testing/browser/fake-tinybird.ts',
      url: `${FAKE_TINYBIRD_URL}/health`,
      reuseExistingServer: false,
    },
    {
      command: `pnpm --filter @web-analytics/dashboard exec wrangler dev --port 3104 --ip 127.0.0.1 --env-file ${ENV_FILE}`,
      url: `${WORKER_URL}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
