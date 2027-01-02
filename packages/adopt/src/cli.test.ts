import { describe, expect, it } from 'vitest';

import { runCli } from './cli.ts';
import { type Files } from './cli-ports.ts';
import { fakeWorkspace, marker } from './fake-workspace.ts';

const COMMIT = 'c'.repeat(40);
const OLDER = 'd'.repeat(40);

type Repo = Readonly<Record<string, string>>;

const fakeRepo = (initial: Repo) => {
  const stored = new Map(Object.entries(initial));
  const files: Files = {
    read: path => stored.get(path),
    list: () => [],
    write: (path, content) => {
      stored.set(path, content);
    },
  };
  return { files, stored };
};

const run = async ({
  args,
  repo = {},
  env = {},
  workspace = {},
}: {
  readonly args: readonly string[];
  readonly repo?: Repo;
  readonly env?: Readonly<Record<string, string>>;
  readonly workspace?: Parameters<typeof fakeWorkspace>[0];
}) => {
  const { files, stored } = fakeRepo(repo);
  const result = await runCli({
    args,
    env,
    files,
    connect: () => fakeWorkspace(workspace),
    visit: () => Promise.resolve({ status: 404, body: '' }),
    github: path =>
      Promise.resolve(path === '' ? { default_branch: 'main' } : undefined),
    listRemoteTag: tag =>
      Promise.resolve(
        tag === 'analytics-v1' ? `${COMMIT}\trefs/tags/${tag}\n` : ''
      ),
  });
  return { ...result, repo: Object.fromEntries(stored) };
};

describe('pin', () => {
  it('stores only the commit for a deployer', async () => {
    const { exitCode, repo, output } = await run({
      args: ['pin', 'analytics-v1', '--deployer'],
    });

    expect(exitCode).toBe(0);
    expect(repo).toEqual({
      'tinybird/web-analytics.pin': `${COMMIT}\n`,
      'tinybird/.gitignore': '.tinyb\n',
    });
    expect(output).toContain(COMMIT);
  });

  it('pins the client dependency and its build permission for a client', async () => {
    const { exitCode, repo } = await run({
      args: ['pin', 'analytics-v1', '--client'],
      repo: { 'package.json': '{\n  "name": "site"\n}\n' },
    });

    expect(exitCode).toBe(0);
    expect(repo['package.json']).toContain(`#${COMMIT}&path:/packages/client`);
    expect(repo['pnpm-workspace.yaml']).toContain(
      `/${COMMIT}#path:/packages/client: true`
    );
    expect(repo).not.toHaveProperty('tinybird/web-analytics.pin');
  });

  it('pins a repo that is both to one commit', async () => {
    const { repo } = await run({
      args: ['pin', 'analytics-v1', '--client', '--deployer'],
      repo: { 'package.json': '{}' },
    });

    expect(repo['tinybird/web-analytics.pin']).toBe(`${COMMIT}\n`);
    expect(repo['package.json']).toContain(COMMIT);
  });

  it('moves the deploy workflow to the same commit when there is one', async () => {
    const path = '.github/workflows/deploy-tinybird.yml';
    const caller = (commit: string): string =>
      `    uses: arielperez82/web-analytics/.github/workflows/deploy-workspace.yml@${commit}\n    with:\n      environment: live\n`;

    const { repo } = await run({
      args: ['pin', 'analytics-v1', '--deployer'],
      repo: { [path]: caller('d'.repeat(40)) },
    });

    expect(repo).toEqual({
      'tinybird/web-analytics.pin': `${COMMIT}\n`,
      'tinybird/.gitignore': '.tinyb\n',
      [path]: caller(COMMIT),
    });
  });

  it('pins the dashboard on its own, and leaves the workspace where it is', async () => {
    const tinybird = '.github/workflows/deploy-tinybird.yml';
    const dashboard = '.github/workflows/deploy-dashboard.yml';
    const caller = (workflow: string, commit: string): string =>
      `    uses: arielperez82/web-analytics/.github/workflows/${workflow}@${commit}\n`;
    const before = {
      'tinybird/web-analytics.pin': `${OLDER}\n`,
      [tinybird]: caller('deploy-workspace.yml', OLDER),
      [dashboard]: caller('deploy-dashboard.yml', OLDER),
    };

    const { exitCode, repo } = await run({
      args: ['pin', 'analytics-v1', '--dashboard'],
      repo: before,
    });

    expect(exitCode).toBe(0);
    expect(repo).toEqual({
      ...before,
      'dashboard/web-analytics.pin': `${COMMIT}\n`,
      [dashboard]: caller('deploy-dashboard.yml', COMMIT),
    });
  });

  it('leaves the dashboard where it is when it pins the workspace', async () => {
    const dashboard = {
      'dashboard/web-analytics.pin': `${OLDER}\n`,
      '.github/workflows/deploy-dashboard.yml': `uses: arielperez82/web-analytics/.github/workflows/deploy-dashboard.yml@${OLDER}\n`,
    };

    const { repo } = await run({
      args: ['pin', 'analytics-v1', '--deployer'],
      repo: dashboard,
    });

    expect(repo).toMatchObject(dashboard);
  });

  it.each([
    ['node_modules', 'node_modules\n.tinyb\n'],
    ['.tinyb', '.tinyb'],
    ['# .tinyb\n', '# .tinyb\n.tinyb\n'],
    ['!.tinyb\n', '!.tinyb\n.tinyb\n'],
  ])(
    'keeps the login file of tb, which holds an admin token, out of git: %j',
    async (before, after) => {
      const { repo } = await run({
        args: ['pin', COMMIT, '--deployer'],
        repo: { 'tinybird/.gitignore': before },
      });

      expect(repo['tinybird/.gitignore']).toBe(after);
    }
  );

  it.each(['pnpm@10.30.3', 'pnpm@9.0.0', 'npm@11.0.0', 'yarn@4.0.0'])(
    'does not pin the client in a site that uses %s, which cannot install it',
    async packageManager => {
      const before = { 'package.json': JSON.stringify({ packageManager }) };

      const { exitCode, output, repo } = await run({
        args: ['pin', COMMIT, '--client', '--deployer'],
        repo: before,
      });

      expect(exitCode).toBe(1);
      expect(output).toContain('pnpm 11 or later');
      expect(output).toContain(packageManager);
      expect(repo).toEqual(before);
    }
  );

  it.each(['pnpm@11.0.0', 'pnpm@12.31.0+sha512.abc'])(
    'pins the client in a site that uses %s',
    async packageManager => {
      const { exitCode } = await run({
        args: ['pin', COMMIT, '--client'],
        repo: { 'package.json': JSON.stringify({ packageManager }) },
      });

      expect(exitCode).toBe(0);
    }
  );

  it('changes nothing when the tag does not exist', async () => {
    const { exitCode, repo, output } = await run({
      args: ['pin', 'analytics-v2', '--deployer'],
      repo: { 'tinybird/web-analytics.pin': 'before\n' },
    });

    expect(exitCode).toBe(1);
    expect(output).toContain('no tag analytics-v2');
    expect(repo).toEqual({ 'tinybird/web-analytics.pin': 'before\n' });
  });

  it('changes nothing for a repo that is both when the client part cannot be written', async () => {
    const { exitCode, repo } = await run({
      args: ['pin', 'analytics-v1', '--client', '--deployer'],
      repo: {
        'package.json': '{}',
        'pnpm-workspace.yaml': 'allowBuilds: {}\n',
      },
    });

    expect(exitCode).toBe(1);
    expect(repo).toEqual({
      'package.json': '{}',
      'pnpm-workspace.yaml': 'allowBuilds: {}\n',
    });
  });

  it('refuses to pin a client where there is no package.json', async () => {
    const { exitCode, output } = await run({
      args: ['pin', 'analytics-v1', '--client'],
    });

    expect(exitCode).toBe(1);
    expect(output).toContain('package.json');
  });

  it.each([
    [[]],
    [['pin']],
    [['pin', 'analytics-v1']],
    [['pin', 'analytics-v1', '--other']],
    [['pin', 'analytics-v1', 'analytics-v2', '--client']],
    [['launch']],
  ])('shows how to use it for %j', async args => {
    const { exitCode, output, repo } = await run({ args });

    expect(exitCode).toBe(2);
    expect(output).toContain('web-analytics-adopt pin <analytics-vN | commit>');
    expect(repo).toEqual({});
  });
});

describe('guard', () => {
  const env = {
    GITHUB_REPOSITORY: 'someone/site',
    TINYBIRD_HOST: 'https://api.example.test',
    TINYBIRD_TOKEN: 'secret-token',
  };
  const repo = { 'tinybird/web-analytics.pin': `${COMMIT}\n` };

  it('says the deploy may go ahead', async () => {
    const { exitCode, output } = await run({
      args: ['guard', 'stage'],
      repo,
      env,
    });

    expect(exitCode).toBe(0);
    expect(output).toContain(`someone/site may stage ${COMMIT}`);
  });

  it('stops the deploy with a non-zero exit code', async () => {
    const workspace = { datasources: 1, live: marker('other/site', COMMIT) };

    const { exitCode, output } = await run({
      args: ['guard', 'stage'],
      repo,
      env,
      workspace,
    });

    expect(exitCode).toBe(1);
    expect(output).toContain('other/site deployed this workspace');
  });

  it('takes over from the owner it is told about', async () => {
    const workspace = { datasources: 1, live: marker('other/site', COMMIT) };

    const { exitCode } = await run({
      args: ['guard', 'stage', '--take-over-from', 'other/site'],
      repo,
      env,
      workspace,
    });

    expect(exitCode).toBe(0);
  });

  it('reads an empty take-over, which is what an unset workflow input gives, as none', async () => {
    const { exitCode } = await run({
      args: ['guard', 'stage', '--take-over-from', ''],
      repo,
      env,
      workspace: { datasources: 1 },
    });

    expect(exitCode).toBe(1);
  });

  it.each(['GITHUB_REPOSITORY', 'TINYBIRD_HOST', 'TINYBIRD_TOKEN'])(
    'stops when %s is empty',
    async name => {
      const { exitCode, output } = await run({
        args: ['guard', 'stage'],
        repo,
        env: { ...env, [name]: '' },
      });

      expect(exitCode).toBe(1);
      expect(output).toContain(`${name} is not set`);
    }
  );

  it.each<Repo>([{}, { 'tinybird/web-analytics.pin': 'main\n' }])(
    'stops without a pinned commit: %j',
    async unpinned => {
      const { exitCode, output } = await run({
        args: ['guard', 'stage'],
        repo: unpinned,
        env,
      });

      expect(exitCode).toBe(1);
      expect(output).toContain(
        'tinybird/web-analytics.pin must hold one full commit hash'
      );
    }
  );

  it.each([
    [['guard']],
    [['guard', 'deploy']],
    [['guard', 'stage', 'promote']],
  ])('shows how to use it for %j', async args => {
    const { exitCode, output } = await run({ args, repo, env });

    expect(exitCode).toBe(2);
    expect(output).toContain('web-analytics-adopt guard <stage | promote>');
  });
});

describe('doctor', () => {
  it('lists every check and exits non-zero when one fails', async () => {
    const { exitCode, output } = await run({
      args: ['doctor', 'deployer', '--environment', 'live'],
      repo: { 'tinybird/web-analytics.pin': `${COMMIT}\n` },
    });

    expect(exitCode).toBe(1);
    expect(output).toContain(
      `ok    deploy pin: tinybird/web-analytics.pin holds ${COMMIT}.`
    );
    expect(output).toContain(
      'FAIL  deploy branch rule: There is no environment live'
    );
  });

  it('does not fail on what it could not check, and shows it as skipped', async () => {
    const { repo } = await run({
      args: ['pin', 'analytics-v1', '--client'],
      repo: { 'package.json': '{}' },
    });

    const { exitCode, output } = await run({
      args: ['doctor', 'client'],
      repo,
    });

    expect(exitCode).toBe(0);
    expect(output).toContain(
      'skip  tracker token: Set TINYBIRD_HOST and TINYBIRD_TRACKER_TOKEN'
    );
  });

  it('checks the tracker token when it is given one', async () => {
    const env = {
      TINYBIRD_HOST: 'https://api.example.test',
      TINYBIRD_TRACKER_TOKEN: 'public',
    };

    const { output } = await run({
      args: ['doctor', 'client'],
      repo: { 'package.json': '{}' },
      env,
    });

    expect(output).toContain('FAIL  tracker token: The workspace answered 404');
  });

  it('needs the workspace settings to check a workspace', async () => {
    const { exitCode, output } = await run({
      args: ['doctor', 'workspace'],
      repo: { 'tinybird/web-analytics.pin': COMMIT },
      env: { GITHUB_REPOSITORY: 'someone/site' },
    });

    expect(exitCode).toBe(1);
    expect(output).toContain('TINYBIRD_HOST is not set');
  });

  it.each([[['doctor']], [['doctor', 'site']], [['doctor', 'deployer']]])(
    'shows how to use it for %j',
    async args => {
      const { exitCode, output } = await run({ args });

      expect(exitCode).toBe(2);
      expect(output).toContain(
        'web-analytics-adopt doctor <client | deployer | dashboard | workspace | live-dashboard>'
      );
    }
  );
});

describe('doctor dashboard', () => {
  it('checks the pin, the workflow and the settings of the dashboard, not those of the workspace', async () => {
    const { exitCode, output } = await run({
      args: ['doctor', 'dashboard', '--environment', 'dashboard'],
      repo: { 'dashboard/web-analytics.pin': `${COMMIT}\n` },
    });

    expect(exitCode).toBe(1);
    expect(output).toContain(
      `ok    deploy pin: dashboard/web-analytics.pin holds ${COMMIT}.`
    );
    expect(output).toContain(
      "FAIL  deploy workflow: .github/workflows/deploy-dashboard.yml must call web-analytics' deploy-dashboard.yml at the commit in dashboard/web-analytics.pin."
    );
    expect(output).not.toContain('tinybird');
  });

  it('needs to know the environment', async () => {
    const { exitCode } = await run({ args: ['doctor', 'dashboard'] });

    expect(exitCode).toBe(2);
  });
});

describe('guard promote', () => {
  const promote = (stagedCommit: string) =>
    run({
      args: ['guard', 'promote'],
      repo: { 'tinybird/web-analytics.pin': `${COMMIT}\n` },
      env: {
        GITHUB_REPOSITORY: 'someone/site',
        TINYBIRD_HOST: 'https://api.example.test',
        TINYBIRD_TOKEN: 'admin',
      },
      workspace: { staged: marker('someone/site', stagedCommit) },
    });

  it('lets only the pinned commit go live', async () => {
    const pinned = await promote(COMMIT);
    const other = await promote('d'.repeat(40));

    expect(pinned.exitCode).toBe(0);
    expect(other.exitCode).toBe(1);
    expect(other.output).toContain('stage again');
  });
});

describe('help', () => {
  it.each(['--help', '-h'])('answers %s without failing', async flag => {
    const { exitCode, output } = await run({ args: [flag] });

    expect(exitCode).toBe(0);
    expect(output).toContain('Usage:');
  });
});

describe('an option that is given a flag for its value', () => {
  it.each(
    ['-h', '--help'].flatMap(flag =>
      ['stage', 'promote', 'dashboard'].flatMap(subject => [
        ['guard', subject, '--take-over-from', flag],
        ['guard', subject, `--take-over-from=${flag}`],
        ['guard', subject, flag],
      ])
    )
  )('never lets %s %s %s pass for a guard that ran', async (...args) => {
    const { exitCode } = await run({ args });

    expect(exitCode).not.toBe(0);
  });
});
