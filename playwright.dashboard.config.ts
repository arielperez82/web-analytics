import path from 'node:path';

import { defineConfig } from '@playwright/test';

import {
  EMPTY_DASHBOARD_PORT,
  EMPTY_DASHBOARD_URL,
  FAKE_TINYBIRD_URL,
} from './testing/browser/paste-in-dashboard';

const DASHBOARD_PORT = 3101;
const dashboardUrl = `http://localhost:${DASHBOARD_PORT}`;

const devServer = (port: number, url: string, distDir: string) => ({
  command: `pnpm --filter @web-analytics/dashboard exec next dev --port ${port}`,
  url: `${url}/login`,
  reuseExistingServer: false,
  timeout: 120_000,
  env: {
    NEXT_DIST_DIR: distDir,
    NEXT_DEV_INDICATORS: '0',
    NODE_ENV: 'development',
    NEXTAUTH_URL: url,
    NEXTAUTH_SECRET: 'acceptance-nextauth-secret',
    ALLOWED_EMAILS: 'acceptance@example.com',
    DASHBOARD_DEV_LOGIN: '1',
  },
});

const empty = devServer(
  EMPTY_DASHBOARD_PORT,
  EMPTY_DASHBOARD_URL,
  '.next-acceptance-empty'
);

const withProjects = devServer(
  DASHBOARD_PORT,
  dashboardUrl,
  '.next-acceptance'
);

export default defineConfig({
  testDir: '.',
  testMatch: ['acceptance/dashboard/**/*.spec.ts'],
  testIgnore: [path.join(import.meta.dirname, '.claude/**')],
  fullyParallel: true,
  reporter: 'list',
  timeout: 60_000,
  use: { baseURL: dashboardUrl, browserName: 'chromium' },
  webServer: [
    {
      command: 'pnpm exec tsx testing/browser/fake-tinybird.ts',
      url: `${FAKE_TINYBIRD_URL}/health`,
      reuseExistingServer: false,
    },
    // Blank, so a token in a developer's own .env.local does not give it a project.
    { ...empty, env: { ...empty.env, TINYBIRD_TOKEN: '' } },
    {
      ...withProjects,
      env: {
        ...withProjects.env,
        DASHBOARD_PROJECTS: JSON.stringify([
          {
            id: 'acceptance',
            name: 'Acceptance',
            host: 'http://127.0.0.1:1',
            tokenEnv: 'ACCEPTANCE_READ_TOKEN',
            tenant: 'acceptance',
            goals: [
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
            ],
          },
          {
            id: 'second',
            name: 'Second site',
            host: 'http://127.0.0.1:1',
            tokenEnv: 'SECOND_READ_TOKEN',
            tenant: 'second-tenant',
            goals: [{ name: 'Second goal', path: '/second/done' }],
          },
        ]),
        ACCEPTANCE_READ_TOKEN: 'unused-acceptance-token',
        SECOND_READ_TOKEN: 'unused-second-token',
      },
    },
  ],
});
