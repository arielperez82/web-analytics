import { describe, expect, it } from 'vitest';

import { type Check } from './check.ts';
import { checkDashboard } from './doctor-dashboard.ts';

const PIN = 'a'.repeat(40);

const SETTINGS = {
  '/environments/live/variables/CLOUDFLARE_ACCOUNT_ID': {},
  '/environments/live/variables/DASHBOARD_WORKER': {},
  '/environments/live/variables/DASHBOARD_URL': {},
  '/environments/live/secrets/CLOUDFLARE_API_TOKEN': {},
};

const ENVIRONMENT = {
  '': { default_branch: 'main', private: false },
  '/environments/live': {
    deployment_branch_policy: {
      custom_branch_policies: true,
      protected_branches: false,
    },
  },
  '/environments/live/deployment-branch-policies': {
    branch_policies: [{ name: 'main' }],
  },
};

const STORED = {
  'dashboard/web-analytics.pin': `${PIN}\n`,
  '.github/workflows/deploy-dashboard.yml': `jobs:\n  dashboard:\n    uses: arielperez82/web-analytics/.github/workflows/deploy-dashboard.yml@${PIN}\n`,
};

const check = (
  changes: Readonly<Record<string, unknown>> = {},
  stored: Readonly<Record<string, string>> = STORED
) => {
  const found: Readonly<Record<string, unknown>> = {
    ...ENVIRONMENT,
    ...SETTINGS,
    ...changes,
  };
  return checkDashboard({
    environment: 'live',
    files: {
      read: path => stored[path],
      list: () => [],
      write: () => {
        throw new Error('doctor must not write');
      },
    },
    github: path => Promise.resolve(found[path]),
  });
};

const failing = (checks: readonly Check[]) =>
  checks.filter(({ status }) => status === 'fail').map(({ name }) => name);

describe('checkDashboard', () => {
  it('passes a repo that has the pin, the workflow and all four settings', async () => {
    const checks = await check();

    expect(checks.map(({ name, status }) => [name, status])).toEqual([
      ['deploy pin', 'ok'],
      ['deploy workflow', 'ok'],
      ['deploy branch rule', 'ok'],
      ['Cloudflare account', 'ok'],
      ['Worker name', 'ok'],
      ['dashboard address', 'ok'],
      ['deploy token', 'ok'],
    ]);
  });

  it.each([
    ['Cloudflare account', 'variables/CLOUDFLARE_ACCOUNT_ID'],
    ['Worker name', 'variables/DASHBOARD_WORKER'],
    ['dashboard address', 'variables/DASHBOARD_URL'],
    ['deploy token', 'secrets/CLOUDFLARE_API_TOKEN'],
  ])('fails the %s when nothing holds %s', async (name, setting) => {
    const checks = await check({
      [`/environments/live/${setting}`]: undefined,
    });

    expect(failing(checks)).toEqual([name]);
  });

  it('fails a workflow that runs another commit than the pinned one', async () => {
    const checks = await check(
      {},
      { ...STORED, 'dashboard/web-analytics.pin': 'b'.repeat(40) }
    );

    expect(failing(checks)).toEqual(['deploy workflow']);
  });

  it('says how to pin it', async () => {
    const [pin] = await check({}, {});

    expect(pin?.detail).toContain('pin <analytics-vN> --dashboard');
  });

  it('warns about a token on a private repo, and calls it what it is', async () => {
    const checks = await check({
      '': { default_branch: 'main', private: true },
      '/environments/live/secrets/CLOUDFLARE_API_TOKEN': undefined,
      '/actions/secrets/CLOUDFLARE_API_TOKEN': {},
    });

    expect(checks.find(({ status }) => status === 'warn')?.detail).toContain(
      'can use this Cloudflare token'
    );
  });

  it('does not have someone delete a second token that another deploy may need', async () => {
    const checks = await check({
      '/actions/secrets/CLOUDFLARE_API_TOKEN': {},
    });

    expect(
      checks.find(({ name }) => name === 'deploy branch rule')?.detail
    ).toContain('delete it, unless another workflow needs it');
  });

  it('names everything a private repo on GitHub Free has to set', async () => {
    const checks = await check({
      '': { default_branch: 'main', private: true },
      '/environments/live': undefined,
    });

    expect(
      checks.find(({ name }) => name === 'deploy branch rule')?.detail
    ).toContain(
      'set CLOUDFLARE_ACCOUNT_ID, DASHBOARD_WORKER, DASHBOARD_URL and CLOUDFLARE_API_TOKEN on the repo'
    );
  });
});
