import path from 'node:path';

import { defineConfig } from '@playwright/test';

const DASHBOARD_PORT = 3101;
const dashboardUrl = `http://localhost:${DASHBOARD_PORT}`;

export default defineConfig({
  testDir: '.',
  testMatch: ['acceptance/dashboard/**/*.spec.ts'],
  testIgnore: [path.join(import.meta.dirname, '.claude/**')],
  fullyParallel: true,
  reporter: 'list',
  timeout: 60_000,
  use: { baseURL: dashboardUrl, browserName: 'chromium' },
  webServer: {
    command: `pnpm --filter @web-analytics/dashboard exec next dev --port ${DASHBOARD_PORT}`,
    url: `${dashboardUrl}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_DIST_DIR: '.next-acceptance',
      NEXT_DEV_INDICATORS: '0',
      NODE_ENV: 'development',
      NEXTAUTH_URL: dashboardUrl,
      NEXTAUTH_SECRET: 'acceptance-nextauth-secret',
      ALLOWED_EMAILS: 'acceptance@example.com',
      DASHBOARD_DEV_LOGIN: '1',
      DASHBOARD_TENANT_ID: 'acceptance',
      DASHBOARD_GOALS: JSON.stringify([
        { name: 'Signed up', path: '/welcome/done' },
        {
          name: 'Real signups',
          events: [
            { startsWith: ['signup_', 'register_'] },
            { endsWith: '_test', not: true },
          ],
        },
        {
          name: 'Booked per visitor',
          path: '/welcome/back',
          denominator: 'visitor',
        },
      ]),
      TINYBIRD_HOST: 'http://127.0.0.1:1',
      TINYBIRD_TOKEN: 'unused',
    },
  },
});
