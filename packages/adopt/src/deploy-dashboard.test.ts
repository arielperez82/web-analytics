/* eslint-disable security/detect-non-literal-fs-filename, sonarjs/no-os-command-from-path -- the workflow in this repo, temporary directories, and bash from the PATH of whoever runs the tests */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { DASHBOARD } from './deployable.ts';

type Step = {
  readonly id?: string;
  readonly name?: string;
  readonly run?: string;
  readonly if?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly 'working-directory'?: string;
  readonly 'continue-on-error'?: unknown;
};

type Workflow = {
  readonly on: Readonly<Record<string, unknown>>;
  readonly permissions: unknown;
  readonly jobs: Readonly<
    Record<
      string,
      {
        readonly env?: Readonly<Record<string, string>>;
        readonly environment: unknown;
        readonly concurrency: unknown;
        readonly steps: readonly Step[];
      }
    >
  >;
};

const root = join(import.meta.dirname, '../../..');

const workflow = parse(
  readFileSync(join(root, '.github/workflows/deploy-dashboard.yml'), 'utf8')
) as Workflow;

const workerConfiguration = JSON.parse(
  readFileSync(join(root, 'apps/dashboard/wrangler.jsonc'), 'utf8')
    .split('\n')
    .filter(line => !line.trimStart().startsWith('//'))
    .join('\n')
) as Readonly<Record<string, unknown>>;

const jobs = Object.values(workflow.jobs);
const steps = jobs.flatMap(job => job.steps);

const stepsFor = (action: string): readonly Step[] =>
  steps.filter(
    step => step.if === undefined || step.if === `inputs.action == '${action}'`
  );

const positionOf = (action: string, command: string): number =>
  stepsFor(action).findIndex(({ run }) => run?.includes(command));

const SETTINGS = {
  CLOUDFLARE_ACCOUNT_ID: 'a',
  CLOUDFLARE_API_TOKEN: 't',
  DASHBOARD_URL: 'https://x.test',
  DASHBOARD_WORKER: 'w',
};

const runStep = (
  name: string,
  {
    pin,
    env = {},
    tools = {},
  }: {
    readonly pin?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly tools?: Readonly<Record<string, string>>;
  }
) => {
  const cwd = mkdtempSync(join(tmpdir(), 'adopt-dashboard-step-'));
  const output = join(cwd, 'github-output');
  const bin = join(cwd, 'tools');
  writeFileSync(output, '');
  mkdirSync(bin);
  Object.entries(tools).forEach(([tool, script]) => {
    writeFileSync(join(bin, tool), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  });
  mkdirSync(join(cwd, 'caller/dashboard'), { recursive: true });
  if (pin !== undefined) writeFileSync(join(cwd, 'caller', DASHBOARD.pin), pin);
  const script =
    steps.find(step => step.name === name)?.run ?? 'echo no such step; exit 99';
  const { status, stdout, stderr } = spawnSync(
    'bash',
    ['-e', '-o', 'pipefail', '-c', script],
    {
      cwd,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env['PATH'] ?? ''}`,
        GITHUB_OUTPUT: output,
        ...env,
      },
    }
  );
  return { status, stdout, stderr, output: readFileSync(output, 'utf8') };
};

describe('the reusable dashboard workflow', () => {
  it('can only be called from another workflow, so nothing deploys from this repo', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_call']);
    expect(workflow.permissions).toEqual({ contents: 'read' });
  });

  it('builds, then guards, then deploys, then checks what is live', () => {
    const order = [
      'build:dashboard:cloudflare',
      'guard dashboard',
      'opennextjs-cloudflare deploy',
      'doctor live-dashboard',
    ].map(command => positionOf('deploy', command));

    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((one, other) => one - other));
  });

  it.each(['check', 'deploy'])(
    'for %s, does nothing between the guard and the upload, when the Worker could change hands',
    action => {
      expect(positionOf(action, 'opennextjs-cloudflare deploy')).toBe(
        positionOf(action, 'guard dashboard') + 1
      );
    }
  );

  it('uploads nothing when it was asked to check', () => {
    const uploads = stepsFor('check').filter(({ run }) =>
      run?.includes('opennextjs-cloudflare deploy')
    );

    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.run).toContain('--dry-run');
    expect(uploads[0]?.env).not.toHaveProperty('CLOUDFLARE_API_TOKEN');
    expect(positionOf('check', 'doctor live-dashboard')).toBe(-1);
  });

  it('marks what it deploys, and keeps the settings that are on the Worker', () => {
    const uploads = steps.filter(({ run }) =>
      run?.includes('opennextjs-cloudflare deploy')
    );

    expect(uploads).toHaveLength(2);
    uploads.forEach(({ run, env }) => {
      expect(run).toContain('--name "$DASHBOARD_WORKER"');
      expect(run).toContain('--keep-vars');
      expect(run).toContain('--var "DEPLOYING_REPO:$DEPLOYING_REPO"');
      expect(run).toContain('--var "DEPLOYED_COMMIT:$DEPLOYED_COMMIT"');
      expect(env).toMatchObject({
        DEPLOYING_REPO: '${{ github.repository }}',
        DEPLOYED_COMMIT: '${{ steps.pin.outputs.commit }}',
      });
    });
  });

  it('keeps wrangler from printing the settings of a Worker that was last changed in the Cloudflare dashboard', () => {
    expect(steps.find(({ name }) => name === 'Deploy')?.env).toMatchObject({
      WRANGLER_LOG: 'error',
    });
  });

  it('never attaches an address, because wrangler takes one over unasked when nobody can answer it', () => {
    expect(
      steps.filter(({ run }) => /--(domain|route|zone)/.test(run ?? ''))
    ).toEqual([]);
    expect(Object.keys(workerConfiguration)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^(route|routes|env)$/)])
    );
  });

  it('leaves no address open to an older version', () => {
    expect(workerConfiguration).toMatchObject({
      workers_dev: true,
      preview_urls: false,
    });
  });

  it.each([
    'Check the inputs',
    'Guard the Worker',
    'Deploy',
    'Check what is live',
  ])(
    'takes the Worker and the account from the same settings in the step "%s"',
    name => {
      expect(steps.find(step => step.name === name)?.env).toMatchObject({
        CLOUDFLARE_ACCOUNT_ID: '${{ vars.CLOUDFLARE_ACCOUNT_ID }}',
        CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
        DASHBOARD_WORKER: '${{ vars.DASHBOARD_WORKER }}',
      });
    }
  );

  it('puts no expression inside a script, where an input could run as code', () => {
    expect(steps.filter(({ run }) => run?.includes('${{'))).toEqual([]);
  });

  it.each([
    ['check', 0],
    ['deploy', 0],
    ['promote', 1],
    ['', 1],
  ])('for the action %j, ends its first step with %i', (ACTION, status) => {
    expect(
      runStep('Check the inputs', { env: { ...SETTINGS, ACTION } }).status
    ).toBe(status);
  });

  it.each(Object.keys(SETTINGS))(
    'refuses an empty %s, which GitHub does not report',
    name => {
      const { status, stderr } = runStep('Check the inputs', {
        env: { ...SETTINGS, ACTION: 'deploy', [name]: '' },
      });

      expect(status).toBe(1);
      expect(stderr).toContain(name);
    }
  );

  it.each(['x; echo taken', '-h', 'Site', ''])(
    'refuses the Worker name %j, which a shell would get',
    DASHBOARD_WORKER => {
      const { status } = runStep('Check the inputs', {
        env: { ...SETTINGS, ACTION: 'deploy', DASHBOARD_WORKER },
      });

      expect(status).toBe(1);
    }
  );

  it('reads the pinned commit', () => {
    const commit = 'a'.repeat(40);

    expect(
      runStep('Read the pinned commit', { pin: `${commit}\n` })
    ).toMatchObject({ status: 0, output: `commit=${commit}\n` });
  });

  it.each([undefined, '', 'main\n', `${'a'.repeat(39)}\n`])(
    'refuses the pin %j',
    pin => {
      const { status, output } = runStep(
        'Read the pinned commit',
        pin === undefined ? {} : { pin }
      );

      expect(status).not.toBe(0);
      expect(output).toBe('');
    }
  );

  it('keeps the two repos side by side, so that the build does not take the lockfile of the caller for its own', () => {
    const checkouts = steps.filter(({ uses }) =>
      uses?.startsWith('actions/checkout@')
    );

    expect(checkouts.map(step => step.with)).toEqual([
      { path: 'caller', 'persist-credentials': false },
      {
        repository: 'arielperez82/web-analytics',
        ref: '${{ steps.pin.outputs.commit }}',
        path: 'web-analytics',
        'persist-credentials': false,
      },
    ]);
  });

  it('runs every step for both actions or for one it names', () => {
    expect(
      steps
        .flatMap(step => step.if ?? [])
        .filter(
          condition => !/^inputs\.action == '(check|deploy)'$/.test(condition)
        )
    ).toEqual([]);
  });

  it('lets nothing swallow what the guard says, and takes over only from whom the caller named', () => {
    const guards = steps.filter(({ run }) => run?.includes('guard dashboard'));

    expect(guards.map(({ run }) => run)).toEqual([
      'node ../web-analytics/packages/adopt/bin/main.js guard dashboard --take-over-from="$TAKE_OVER_FROM"',
    ]);
    expect(guards[0]).toMatchObject({
      'working-directory': 'caller',
      env: { TAKE_OVER_FROM: '${{ inputs.take_over_from }}' },
    });
    expect(steps.filter(step => 'continue-on-error' in step)).toEqual([]);
  });

  it('shows the Cloudflare token only to the steps that talk to Cloudflare, never to the build', () => {
    expect(JSON.stringify(jobs.map(job => job.env ?? {}))).not.toContain(
      'TOKEN'
    );
    expect(
      steps
        .filter(({ env }) => env !== undefined && 'CLOUDFLARE_API_TOKEN' in env)
        .map(({ name }) => name)
    ).toEqual([
      'Check the inputs',
      'Guard the Worker',
      'Deploy',
      'Check what is live',
    ]);
  });

  it('pins every action it uses to a commit, because they run next to a token', () => {
    const used = steps.flatMap(({ uses }) => uses ?? []);

    expect(used.length).toBeGreaterThan(0);
    expect(used.filter(uses => !/@[0-9a-f]{40}$/.test(uses))).toEqual([]);
  });

  it('runs in the environment the caller names, one at a time', () => {
    expect(jobs.map(job => job.environment)).toEqual([
      { name: '${{ inputs.environment }}' },
    ]);
    expect(jobs.map(job => job.concurrency)).toEqual([
      { group: 'dashboard-deploy', 'cancel-in-progress': false },
    ]);
  });

  describe('the check of what is live', () => {
    const attempts = (script: string) =>
      runStep('Check what is live', {
        tools: {
          node: `echo attempt; ${script}`,
          sleep: 'exit 0',
        },
      });
    const count = (stdout: string): number =>
      stdout.split('\n').filter(line => line === 'attempt').length;

    it('passes as soon as it is', () => {
      const { status, stdout } = attempts('exit 0');

      expect(status).toBe(0);
      expect(count(stdout)).toBe(1);
    });

    it('tries again while a new address is not working yet', () => {
      const { status, stdout } = attempts(
        'if [ -e tried ]; then exit 0; fi; touch tried; exit 1'
      );

      expect(status).toBe(0);
      expect(count(stdout)).toBe(2);
    });

    it('fails in the end', () => {
      const { status, stdout } = attempts('exit 1');

      expect(status).toBe(1);
      expect(count(stdout)).toBe(6);
    });
  });
});
