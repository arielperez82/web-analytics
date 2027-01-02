/* eslint-disable security/detect-non-literal-fs-filename, sonarjs/no-os-command-from-path -- the workflow in this repo, temporary directories, and bash from the PATH of whoever runs the tests */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = {
  readonly id?: string;
  readonly name?: string;
  readonly run?: string;
  readonly if?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly 'continue-on-error'?: unknown;
};

type Workflow = {
  readonly on: Readonly<Record<string, unknown>>;
  readonly jobs: Readonly<
    Record<
      string,
      {
        readonly env?: unknown;
        readonly environment: unknown;
        readonly steps: readonly Step[];
      }
    >
  >;
};

const workflow = parse(
  readFileSync(
    join(
      import.meta.dirname,
      '../../../.github/workflows/deploy-workspace.yml'
    ),
    'utf8'
  )
) as Workflow;

const steps = Object.values(workflow.jobs).flatMap(job => job.steps);

const stepsFor = (action: string): readonly Step[] =>
  steps.filter(
    step => step.if === undefined || step.if.includes(`'${action}'`)
  );

const positionOf = (action: string, command: string): number =>
  stepsFor(action).findIndex(({ run }) => run?.includes(command));

const runStep = (
  name: string,
  {
    pin,
    env = {},
  }: { readonly pin?: string; readonly env?: Record<string, string> }
) => {
  const cwd = mkdtempSync(join(tmpdir(), 'adopt-step-'));
  const output = join(cwd, 'github-output');
  writeFileSync(output, '');
  mkdirSync(join(cwd, 'tinybird'));
  if (pin !== undefined) {
    writeFileSync(join(cwd, 'tinybird/web-analytics.pin'), pin);
  }
  const script =
    steps.find(step => step.name === name)?.run ?? 'echo no such step; exit 99';
  const { status, stderr } = spawnSync(
    'bash',
    ['-e', '-o', 'pipefail', '-c', script],
    {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], GITHUB_OUTPUT: output, ...env },
    }
  );
  return { status, stderr, output: readFileSync(output, 'utf8') };
};

describe('the reusable deploy workflow', () => {
  it('can only be called from another workflow, so nothing deploys from this repo', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_call']);
  });

  it.each([
    ['check', 'guard stage', 'deploy --check'],
    ['stage', 'guard stage', 'deploy --no-auto'],
    ['promote', 'guard promote', 'deployment promote'],
  ])('for %s, runs %s before %s', (action, guard, deploy) => {
    expect(positionOf(action, guard)).toBeGreaterThanOrEqual(0);
    expect(positionOf(action, deploy)).toBeGreaterThan(
      positionOf(action, guard)
    );
  });

  it('makes nothing live unless it was asked to promote', () => {
    expect(positionOf('check', 'deployment promote')).toBe(-1);
    expect(positionOf('stage', 'deployment promote')).toBe(-1);
    expect(positionOf('check', 'deploy --no-auto')).toBe(-1);
  });

  it('checks what is live after a promote', () => {
    expect(positionOf('promote', 'doctor workspace')).toBeGreaterThan(
      positionOf('promote', 'deployment promote')
    );
  });

  it('marks what it checks and stages with the calling repo and the pinned commit', () => {
    const deploys = steps.filter(({ run }) => run?.includes('tinybird deploy'));

    expect(deploys).toHaveLength(2);
    deploys.forEach(({ env }) => {
      expect(env).toMatchObject({
        DEPLOYING_REPO: '${{ github.repository }}',
        DEPLOYED_COMMIT: '${{ steps.pin.outputs.commit }}',
      });
    });
  });

  it('puts no expression inside a script, where an input could run as code', () => {
    expect(steps.filter(({ run }) => run?.includes('${{'))).toEqual([]);
  });

  it('refuses an action it does not know', () => {
    const env = { TINYBIRD_HOST: 'https://x.test', TINYBIRD_TOKEN: 't' };

    expect(
      runStep('Check the inputs', { env: { ...env, ACTION: 'deploy' } }).status
    ).toBe(1);
    expect(
      runStep('Check the inputs', { env: { ...env, ACTION: 'stage' } }).status
    ).toBe(0);
  });

  it.each(['TINYBIRD_HOST', 'TINYBIRD_TOKEN'])(
    'refuses an empty %s, which GitHub does not report',
    name => {
      const env = {
        ACTION: 'stage',
        TINYBIRD_HOST: 'https://x.test',
        TINYBIRD_TOKEN: 't',
        [name]: '',
      };

      const { status, stderr } = runStep('Check the inputs', { env });

      expect(status).toBe(1);
      expect(stderr).toContain(name);
    }
  );

  it('reads the pinned commit', () => {
    const commit = 'a'.repeat(40);

    expect(
      runStep('Read the pinned commit', { pin: `${commit}\n` })
    ).toMatchObject({
      status: 0,
      output: `commit=${commit}\n`,
    });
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

  it('runs in the environment the caller names', () => {
    expect(Object.values(workflow.jobs).map(job => job.environment)).toEqual([
      { name: '${{ inputs.environment }}' },
    ]);
  });

  it('checks out web-analytics at the pinned commit and at no other', () => {
    const checkouts = steps.filter(({ uses }) =>
      uses?.startsWith('actions/checkout@')
    );

    expect(checkouts.map(step => step.with)).toEqual([
      undefined,
      {
        repository: 'arielperez82/web-analytics',
        ref: '${{ steps.pin.outputs.commit }}',
        path: 'web-analytics',
      },
    ]);
  });

  it('runs every step only for the actions it is written for', () => {
    const conditions = steps.flatMap(step => step.if ?? []);

    expect(
      conditions.filter(
        condition =>
          !/^inputs\.action == '(check|stage|promote)'( \|\| inputs\.action == '(check|stage|promote)')*$/.test(
            condition
          )
      )
    ).toEqual([]);
  });

  it.each(['stage', 'promote'])(
    'lets nothing swallow what guard %s says, and takes over only from whom the caller named',
    stage => {
      const guards = steps.filter(({ run }) => run?.includes(`guard ${stage}`));

      expect(guards.map(({ run }) => run)).toEqual([
        `node web-analytics/packages/adopt/bin/main.js guard ${stage} --take-over-from="$TAKE_OVER_FROM"`,
      ]);
      expect(guards[0]?.env).toMatchObject({
        TAKE_OVER_FROM: '${{ inputs.take_over_from }}',
      });
      expect(steps.filter(step => 'continue-on-error' in step)).toEqual([]);
    }
  );

  it.each([
    ['check', 'guard stage', 'deploy --check'],
    ['stage', 'guard stage', 'deploy --no-auto'],
    ['promote', 'guard promote', 'deployment promote'],
  ])(
    'for %s, does nothing between %s and %s, when another repo could stage',
    (action, guard, deploy) => {
      expect(positionOf(action, deploy)).toBe(positionOf(action, guard) + 1);
      expect(stepsFor(action)[positionOf(action, deploy)]?.run).not.toContain(
        'install'
      );
    }
  );

  it('shows the deploy token only to the steps that talk to Tinybird', () => {
    const [job] = Object.values(workflow.jobs);
    const withToken = steps
      .filter(({ env }) => env !== undefined && 'TINYBIRD_TOKEN' in env)
      .map(({ name }) => name);

    expect(JSON.stringify(job?.env ?? {})).not.toContain('TINYBIRD_TOKEN');
    expect(withToken).toEqual([
      'Check the inputs',
      'Guard the workspace before staging',
      'Check',
      'Stage',
      'Guard the workspace before promoting',
      'Promote',
      'Check what is live',
    ]);
  });

  it('pins every action it uses to a commit, because they run next to an admin token', () => {
    const used = steps.flatMap(({ uses }) => uses ?? []);

    expect(used.length).toBeGreaterThan(0);
    expect(used.filter(uses => !/@[0-9a-f]{40}$/.test(uses))).toEqual([]);
  });

  it('installs the Tinybird CLI with a Python it supports, whatever the runner has by default', () => {
    const promote = stepsFor('promote');
    const setup = promote.findIndex(({ uses }) =>
      uses?.startsWith('actions/setup-python@')
    );
    const install = positionOf('promote', 'pipx install');

    expect(setup).toBeGreaterThanOrEqual(0);
    expect(promote[setup]).toMatchObject({
      id: 'python',
      with: { 'python-version': '3.13' },
    });
    expect(install).toBeGreaterThan(setup);
    expect(promote[install]).toMatchObject({
      env: { PYTHON: '${{ steps.python.outputs.python-path }}' },
      run: expect.stringContaining('pipx install --python "$PYTHON" '),
    });
  });

  it('takes the pnpm version from web-analytics, so a caller that names another one can deploy', () => {
    const setup = steps.filter(({ uses }) =>
      uses?.startsWith('pnpm/action-setup@')
    );

    expect(setup.map(step => step.with)).toEqual([
      { version: 10, package_json_file: 'web-analytics/package.json' },
    ]);
  });
});
