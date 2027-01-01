import { describe, expect, it } from 'vitest';

import { type Check } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { checkClient } from './doctor-client.ts';
import { checkDeployer } from './doctor-deployer.ts';
import { checkWorkspace } from './doctor-workspace.ts';
import { marker } from './fake-workspace.ts';
import { type AskTinybird, type TinybirdAnswer } from './workspace.ts';

const PIN = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const REPO = 'someone/site';

const statusOf = (checks: readonly Check[]) =>
  Object.fromEntries(checks.map(({ name, status }) => [name, status]));

const detailOf = (checks: readonly Check[], name: string) =>
  checks.find(check => check.name === name)?.detail;

const filesWith = (stored: Readonly<Record<string, string>>): Files => ({
  read: path => stored[path],
  write: () => {
    throw new Error('doctor must not write');
  },
  list: dir =>
    Object.keys(stored)
      .filter(path => path.startsWith(`${dir}/`))
      .map(path => path.slice(dir.length + 1)),
});

const githubWith =
  (found: Readonly<Record<string, unknown>>): AskGithub =>
  path =>
    Promise.resolve(
      path in found || path !== ''
        ? found[path]
        : { full_name: REPO, default_branch: 'main' }
    );

const tinybirdWith =
  (answers: Readonly<Record<string, TinybirdAnswer>>): AskTinybird =>
  ({ path, method = 'GET' }) =>
    Promise.resolve(answers[`${method} ${path}`] ?? { status: 404, body: {} });

const manifestAt = (commit: string): string =>
  JSON.stringify({
    dependencies: {
      'tinybird-analytics': `github:arielperez82/web-analytics#${commit}&path:/packages/client`,
    },
  });

const buildAt = (commit: string): string =>
  `allowBuilds:\n  tinybird-analytics@https://codeload.github.com/arielperez82/web-analytics/tar.gz/${commit}#path:/packages/client: true\n`;

const callerAt = (commit: string): string =>
  `jobs:\n  tinybird:\n    uses: arielperez82/web-analytics/.github/workflows/deploy-workspace.yml@${commit}\n`;

const LANDING = 'POST /v0/events?name=analytics_events_landing';
const EVENTS = 'POST /v0/events?name=analytics_events';

describe('checkClient', () => {
  const pinnedSite = {
    'package.json': manifestAt(PIN),
    'pnpm-workspace.yaml': buildAt(PIN),
  };
  const goodTracker = {
    [LANDING]: { status: 202, body: { successful_rows: 0 } },
    [EVENTS]: { status: 403, body: 'Invalid token' },
  };
  const check = ({
    stored = pinnedSite,
    tracker,
    github = {},
    environment = '',
  }: {
    readonly stored?: Readonly<Record<string, string>>;
    readonly tracker?: Readonly<Record<string, TinybirdAnswer>>;
    readonly github?: Readonly<Record<string, unknown>>;
    readonly environment?: string;
  }) =>
    checkClient({
      files: filesWith(stored),
      environment,
      github: githubWith(github),
      ...(tracker === undefined ? {} : { tracker: tinybirdWith(tracker) }),
    });

  it('passes a site pinned to one commit with a tracker token that can only send events', async () => {
    expect(statusOf(await check({ tracker: goodTracker }))).toMatchObject({
      'client pin': 'ok',
      'client build permission': 'ok',
      'tracker token': 'ok',
    });
  });

  it.each([
    ['no client', { 'package.json': '{}' }],
    ['no package.json', {}],
    ['a branch', { 'package.json': manifestAt('main') }],
  ])('fails the pin of a site with %s', async (_, stored) => {
    expect(statusOf(await check({ stored }))).toMatchObject({
      'client pin': 'fail',
    });
  });

  it('fails a build permission left behind at another commit', async () => {
    const stored = { ...pinnedSite, 'pnpm-workspace.yaml': buildAt(OTHER) };

    expect(statusOf(await check({ stored }))).toMatchObject({
      'client build permission': 'fail',
    });
  });

  it.each([
    buildAt(PIN).replace(': true', ': false'),
    `# ${buildAt(PIN).replace('\n  ', '\n#  ')}`,
  ])('fails a build permission that is not in force: %j', async yaml => {
    const stored = { ...pinnedSite, 'pnpm-workspace.yaml': yaml };

    expect(statusOf(await check({ stored }))).toMatchObject({
      'client build permission': 'fail',
    });
  });

  it.each([200, 400, 404, 429, 500])(
    'does not pass a tracker token when analytics_events answers %i, which is no refusal',
    async status => {
      const tracker = { ...goodTracker, [EVENTS]: { status, body: {} } };

      expect(statusOf(await check({ tracker }))).toMatchObject({
        'tracker token': 'fail',
      });
    }
  );

  it('skips the tracker token when it was given none, and says how to give it', async () => {
    const checks = await check({});

    expect(statusOf(checks)).toMatchObject({ 'tracker token': 'skip' });
    expect(detailOf(checks, 'tracker token')).toContain(
      'TINYBIRD_TRACKER_TOKEN'
    );
  });

  it('fails a tracker token that the landing refuses', async () => {
    const tracker = {
      ...goodTracker,
      [LANDING]: { status: 403, body: 'Invalid token' },
    };

    expect(statusOf(await check({ tracker }))).toMatchObject({
      'tracker token': 'fail',
    });
  });

  it('fails a public token that could write past the landing', async () => {
    const tracker = { ...goodTracker, [EVENTS]: { status: 202, body: {} } };

    expect(detailOf(await check({ tracker }), 'tracker token')).toContain(
      'more than'
    );
  });

  describe('settings on a GitHub environment', () => {
    const onEnvironment = {
      '/environments/live/variables/TINYBIRD_HOST': {},
      '/environments/live/variables/TINYBIRD_TRACKER_TOKEN': {},
    };
    const deploy = (job: string) => ({
      ...pinnedSite,
      '.github/workflows/deploy.yml': `jobs:\n  site:\n${job}    env:\n      T: \${{ vars.TINYBIRD_TRACKER_TOKEN }}\n      H: \${{ vars.TINYBIRD_HOST }}\n`,
    });

    it('fails when the workflow that reads them names no environment, so it gets empty values', async () => {
      const checks = await check({
        stored: deploy(''),
        github: onEnvironment,
        environment: 'live',
      });

      expect(statusOf(checks)).toMatchObject({ 'site variables': 'fail' });
      expect(detailOf(checks, 'site variables')).toContain('deploy.yml');
    });

    it.each([
      '    environment: live\n',
      '    environment:\n      name: live\n',
    ])('passes when the workflow names it: %j', async job => {
      const checks = await check({
        stored: deploy(job),
        github: onEnvironment,
        environment: 'live',
      });

      expect(statusOf(checks)).toMatchObject({ 'site variables': 'ok' });
    });

    const workflow = (yaml: string) => ({
      ...pinnedSite,
      '.github/workflows/deploy.yml': yaml,
    });
    const HOST = '${{ vars.TINYBIRD_HOST }}';
    const TOKEN = '${{ vars.TINYBIRD_TRACKER_TOKEN }}';

    it.each([
      [
        'only another job names the environment',
        `jobs:\n  build:\n    env: { T: "${TOKEN}", H: "${HOST}" }\n  publish:\n    environment: live\n`,
      ],
      [
        'the job names a different environment',
        `jobs:\n  build:\n    environment: preview\n    env: { T: "${TOKEN}", H: "${HOST}" }\n`,
      ],
      [
        'they are read above the jobs, where no environment applies',
        `env: { T: "${TOKEN}", H: "${HOST}" }\njobs:\n  build:\n    environment: live\n`,
      ],
      ['no workflow reads them', 'jobs:\n  build:\n    environment: live\n'],
      [
        'no workflow reads one of them',
        `jobs:\n  build:\n    environment: live\n    env: { T: "${TOKEN}" }\n`,
      ],
      [
        'they are only read in a comment',
        `jobs:\n  build:\n    environment: live\n    # ${TOKEN} ${HOST}\n`,
      ],
      ['the workflow cannot be read', `jobs: [\n # ${TOKEN} ${HOST}\n`],
    ])('fails when %s', async (_, yaml) => {
      const checks = await check({
        stored: workflow(yaml),
        github: onEnvironment,
        environment: 'live',
      });

      expect(statusOf(checks)).toMatchObject({ 'site variables': 'fail' });
    });

    it('fails when only one of them is on the environment the job does not name', async () => {
      const checks = await check({
        stored: deploy(''),
        github: {
          '/actions/variables/TINYBIRD_HOST': {},
          '/environments/live/variables/TINYBIRD_TRACKER_TOKEN': {},
        },
        environment: 'live',
      });

      expect(statusOf(checks)).toMatchObject({ 'site variables': 'fail' });
      expect(detailOf(checks, 'site variables')).toContain(
        'TINYBIRD_TRACKER_TOKEN'
      );
    });

    it('fails variables on the repo that no workflow reads', async () => {
      const github = {
        '/actions/variables/TINYBIRD_HOST': {},
        '/actions/variables/TINYBIRD_TRACKER_TOKEN': {},
      };

      expect(
        statusOf(await check({ github, environment: 'live' }))
      ).toMatchObject({ 'site variables': 'fail' });
    });

    it('passes variables set on the repo, which every job reads', async () => {
      const github = {
        '/actions/variables/TINYBIRD_HOST': {},
        '/actions/variables/TINYBIRD_TRACKER_TOKEN': {},
      };

      expect(
        statusOf(
          await check({ stored: deploy(''), github, environment: 'live' })
        )
      ).toMatchObject({
        'site variables': 'ok',
      });
    });

    it('fails when a variable is nowhere, and names it', async () => {
      const github = { '/actions/variables/TINYBIRD_HOST': {} };

      expect(
        detailOf(await check({ github, environment: 'live' }), 'site variables')
      ).toContain('TINYBIRD_TRACKER_TOKEN');
    });

    it('skips them when no environment was named', async () => {
      expect(statusOf(await check({}))).toMatchObject({
        'site variables': 'skip',
      });
    });
  });
});

describe('checkDeployer', () => {
  const stored = {
    'tinybird/web-analytics.pin': `${PIN}\n`,
    'tinybird/.gitignore': '.tinyb\n',
    '.github/workflows/deploy-tinybird.yml': callerAt(PIN),
  };
  const settings = {
    '/environments/live': {
      deployment_branch_policy: {
        custom_branch_policies: true,
        protected_branches: false,
      },
    },
    '/environments/live/deployment-branch-policies': {
      branch_policies: [{ name: 'main' }],
    },
    '/environments/live/variables/TINYBIRD_HOST': {},
    '/environments/live/secrets/TINYBIRD_TOKEN': {},
  };
  const check = (changes: {
    readonly stored?: Readonly<Record<string, string>>;
    readonly github?: Readonly<Record<string, unknown>>;
  }) =>
    checkDeployer({
      files: filesWith(changes.stored ?? stored),
      github: githubWith({ ...settings, ...changes.github }),
      environment: 'live',
    });

  it('passes a repo that is set up', async () => {
    const checks = await check({});

    expect(checks.map(({ status }) => status)).toEqual(checks.map(() => 'ok'));
    expect(checks.length).toBeGreaterThanOrEqual(5);
  });

  it.each<Readonly<Record<string, string>>>([
    {},
    { 'tinybird/web-analytics.pin': 'main\n' },
  ])('fails without a pinned commit: %j', async unpinned => {
    expect(statusOf(await check({ stored: unpinned }))).toMatchObject({
      'deploy pin': 'fail',
    });
  });

  it.each([
    callerAt(OTHER),
    callerAt('main'),
    'jobs: {}\n',
    `${callerAt(PIN)}  other:\n    uses: arielperez82/web-analytics/.github/workflows/deploy-workspace.yml@${OTHER}\n`,
  ])(
    'fails when the workflow does not run the pinned commit: %j',
    async workflow => {
      const checks = await check({
        stored: {
          ...stored,
          '.github/workflows/deploy-tinybird.yml': workflow,
        },
      });

      expect(statusOf(checks)).toMatchObject({ 'deploy workflow': 'fail' });
    }
  );

  it.each([
    ['deploy host', '/environments/live/variables/TINYBIRD_HOST'],
    ['deploy token', '/environments/live/secrets/TINYBIRD_TOKEN'],
  ])('fails when the environment has no %s', async (name, path) => {
    expect(
      statusOf(await check({ github: { [path]: undefined } }))
    ).toMatchObject({ [name]: 'fail' });
  });

  it.each([
    [
      'any branch may use the environment',
      { '/environments/live': { deployment_branch_policy: null } },
    ],
    [
      'the default branch may not',
      {
        '/environments/live/deployment-branch-policies': {
          branch_policies: [{ name: 'release' }],
        },
      },
    ],
    [
      'every branch may, next to the default one',
      {
        '/environments/live/deployment-branch-policies': {
          branch_policies: [{ name: 'main' }, { name: '*' }],
        },
      },
    ],
    [
      'a tag of that name may, and not the branch',
      {
        '/environments/live/deployment-branch-policies': {
          branch_policies: [{ name: 'main', type: 'tag' }],
        },
      },
    ],
    [
      'it relies on branch protection and the default branch has none',
      {
        '/environments/live': {
          deployment_branch_policy: { protected_branches: true },
        },
        '/branches/main': { protected: false },
      },
    ],
    ['there is no such environment', { '/environments/live': undefined }],
  ])('fails the branch rule when %s', async (_, github) => {
    expect(statusOf(await check({ github }))).toMatchObject({
      'deploy branch rule': 'fail',
    });
  });

  describe('a missing environment, before any token is set', () => {
    const missing = {
      '/environments/live': undefined,
      '/environments/live/variables/TINYBIRD_HOST': undefined,
      '/environments/live/secrets/TINYBIRD_TOKEN': undefined,
    };
    const branchRuleOn = async (repo: Readonly<Record<string, unknown>>) =>
      detailOf(
        await check({
          github: { ...missing, '': { default_branch: 'main', ...repo } },
        }),
        'deploy branch rule'
      );

    it.each([{ private: false }, { private: true }])(
      'says which one to create, and who may deploy from it: %j',
      async repo => {
        expect(await branchRuleOn(repo)).toMatch(
          /no environment live.*create it.*only main/
        );
      }
    );

    it('says that a private repo on GitHub Free needs none, and where its settings go', async () => {
      expect(await branchRuleOn({ private: true })).toMatch(
        /GitHub Free needs none.*TINYBIRD_HOST and TINYBIRD_TOKEN on the repo/
      );
    });

    it('does not offer that to a public repo, where the token belongs on the environment', async () => {
      expect(await branchRuleOn({ private: false })).not.toMatch(
        /GitHub Free|on the repo/
      );
    });
  });

  it('fails when a pin is left at the old place, where nothing reads it', async () => {
    const checks = await check({ stored: { ...stored, 'tinybird.pin': PIN } });

    expect(statusOf(checks)).toMatchObject({ 'deploy pin': 'fail' });
    expect(detailOf(checks, 'deploy pin')).toContain('delete tinybird.pin');
  });

  it.each(['', '# .tinyb\n'])(
    'fails when git would take the login file of tb: %j',
    async ignored => {
      const checks = await check({
        stored: { ...stored, 'tinybird/.gitignore': ignored },
      });

      expect(statusOf(checks)).toMatchObject({ 'login file': 'fail' });
    }
  );

  describe('settings on the repo, as a private repo on GitHub Free needs', () => {
    const onRepo = {
      '': { default_branch: 'main', private: true },
      '/environments/live': undefined,
      '/environments/live/deployment-branch-policies': undefined,
      '/environments/live/variables/TINYBIRD_HOST': undefined,
      '/environments/live/secrets/TINYBIRD_TOKEN': undefined,
      '/actions/variables/TINYBIRD_HOST': {},
      '/actions/secrets/TINYBIRD_TOKEN': {},
    };

    it('passes them, and warns that every branch can use the token', async () => {
      const checks = await check({ github: onRepo });

      expect(statusOf(checks)).toMatchObject({
        'deploy host': 'ok',
        'deploy token': 'ok',
        'deploy branch rule': 'warn',
      });
      expect(detailOf(checks, 'deploy branch rule')).toContain('push a branch');
    });

    it.each([
      { default_branch: 'main', private: false },
      { default_branch: 'main' },
    ])('fails them on a repo that could protect the token: %j', async repo => {
      const checks = await check({ github: { ...onRepo, '': repo } });

      expect(statusOf(checks)).toMatchObject({
        'deploy branch rule': 'fail',
      });
    });

    it('fails a public repo that keeps a second copy of the token outside the environment', async () => {
      const github = { '/actions/secrets/TINYBIRD_TOKEN': {} };

      expect(statusOf(await check({ github }))).toMatchObject({
        'deploy branch rule': 'fail',
      });
    });
  });

  it('passes an environment open to protected branches only', async () => {
    const github = {
      '/environments/live': {
        deployment_branch_policy: {
          custom_branch_policies: false,
          protected_branches: true,
        },
      },
      '/branches/main': { protected: true },
    };

    expect(statusOf(await check({ github }))).toMatchObject({
      'deploy branch rule': 'ok',
    });
  });
});

describe('checkWorkspace', () => {
  const trackerScopes = [
    { type: 'DATASOURCES:APPEND', resource: 'analytics_events_landing' },
  ];
  const workspace = ({
    scopes = trackerScopes,
    live = marker(REPO, PIN),
    tokens = {
      status: 200,
      body: { tokens: [{ name: 'tracker', token: 'public-value', scopes }] },
    },
  }: {
    readonly scopes?: readonly unknown[];
    readonly live?: ReturnType<typeof marker>;
    readonly tokens?: TinybirdAnswer;
  }) =>
    tinybirdWith({
      'GET /v0/tokens/': tokens,
      'GET /v1/workspace': { status: 200, body: { name: 'site_analytics' } },
      'GET /v0/pipes/deployed_from.json': {
        status: 200,
        body: { data: [live] },
      },
    });
  const check = (changes: Parameters<typeof workspace>[0]) =>
    checkWorkspace({ repo: REPO, commit: PIN, tinybird: workspace(changes) });

  it('passes when the pinned commit is live and the tracker can only append to the landing', async () => {
    const checks = await check({});

    expect(detailOf(checks, 'workspace')).toContain('site_analytics');
    expect(statusOf(checks)).toEqual({
      workspace: 'ok',
      'deploy token scope': 'ok',
      'tracker scope': 'ok',
      'live commit': 'ok',
    });
  });

  it.each([
    ['another commit', marker(REPO, OTHER)],
    ['another repo', marker('other/site', PIN)],
    ['no marker', marker('', '')],
  ])('fails when what is live has %s', async (_, live) => {
    expect(statusOf(await check({ live }))).toMatchObject({
      'live commit': 'fail',
    });
  });

  it.each([
    [
      [
        ...trackerScopes,
        { type: 'DATASOURCES:APPEND', resource: 'analytics_events' },
      ],
    ],
    [[{ type: 'ADMIN' }]],
    [[{ type: 'DATASOURCES:READ', resource: 'analytics_events_landing' }]],
    [[{ type: 'DATASOURCES:APPEND', resource: 'analytics_events' }]],
    [[]],
  ])('fails a tracker with other scopes: %j', async scopes => {
    expect(statusOf(await check({ scopes }))).toMatchObject({
      'tracker scope': 'fail',
    });
  });

  it('fails a deploy token that is not an admin one', async () => {
    const checks = await check({ tokens: { status: 403, body: {} } });

    expect(statusOf(checks)).toMatchObject({
      'deploy token scope': 'fail',
      'tracker scope': 'skip',
    });
  });

  it('never shows a token', async () => {
    expect(
      JSON.stringify(await check({ scopes: [{ type: 'ADMIN' }] }))
    ).not.toContain('public-value');
  });
});
