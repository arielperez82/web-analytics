/* eslint-disable security/detect-non-literal-fs-filename, sonarjs/no-os-command-from-path -- temporary directories, and git and pnpm from the PATH of whoever runs the tests */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');

const contentsOf = (dir: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    readdirSync(dir).map(name => [name, readFileSync(join(dir, name), 'utf8')])
  );

const runBin = (...args: readonly string[]) => {
  const cwd = mkdtempSync(join(tmpdir(), 'adopt-'));
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(packageDir, 'bin/main.js'), ...args],
    {
      cwd,
      encoding: 'utf8',
    }
  );
  return { status, stdout, stderr, cwd };
};

describe('the committed bin', () => {
  it('is what the source compiles to; run pnpm build:adopt if this fails', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'adopt-bin-'));
    execFileSync(
      'pnpm',
      ['exec', 'tsc', '-p', 'tsconfig.build.json', '--outDir', outDir],
      { cwd: packageDir }
    );

    expect(contentsOf(join(packageDir, 'bin'))).toEqual(contentsOf(outDir));
  });

  it('pins a deployer in the directory it runs in', () => {
    const commit = 'd'.repeat(40);

    const { status, stdout, cwd } = runBin('pin', commit, '--deployer');

    expect(status).toBe(0);
    expect(stdout).toContain(commit);
    expect(contentsOf(join(cwd, 'tinybird'))).toEqual({
      '.gitignore': '.tinyb\n',
      'web-analytics.pin': `${commit}\n`,
    });
  });

  it('reports a failure on stderr with its exit code', () => {
    const { status, stdout, stderr } = runBin('pin', 'main', '--deployer');

    expect(status).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('Cannot pin to "main"');
  });

  it('needs no install script, nor does its one dependency, so pnpm dlx runs it without a build permission', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(join(packageDir, 'package.json'), 'utf8')
    );

    expect(manifest).toHaveProperty('dependencies', { yaml: '2.9.1' });
    expect(manifest).not.toHaveProperty('scripts.prepare');
    expect(manifest).not.toHaveProperty('scripts.install');
    expect(manifest).not.toHaveProperty('scripts.postinstall');
    expect(manifest).toHaveProperty('bin.web-analytics-adopt', 'bin/main.js');
  });
});

describe('doctor deployer, asking GitHub through gh', () => {
  const doctorWithGh = (script: string) => {
    const tools = mkdtempSync(join(tmpdir(), 'adopt-gh-'));
    writeFileSync(join(tools, 'gh'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return spawnSync(
      process.execPath,
      [
        join(packageDir, 'bin/main.js'),
        'doctor',
        'deployer',
        '--environment',
        'live site',
      ],
      { cwd: tools, encoding: 'utf8', env: { PATH: `${tools}:/bin:/usr/bin` } }
    );
  };

  it('reads what is there, and takes a 404 as not being there', () => {
    const { status, stderr } = doctorWithGh(
      `case "$2" in
        */variables/TINYBIRD_HOST) echo '{"name":"TINYBIRD_HOST"}' ;;
        'repos/{owner}/{repo}/environments/live%20site') echo '{"deployment_branch_policy":null}' ;;
        'repos/{owner}/{repo}') echo '{"default_branch":"trunk"}' ;;
        *) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
      esac`
    );

    expect(status).toBe(1);
    expect(stderr).toContain('ok    deploy host');
    expect(stderr).toContain(
      'FAIL  deploy token: Neither the environment nor the repo has a TINYBIRD_TOKEN secret.'
    );
    expect(stderr).toContain('limit the environment to trunk');
  });

  it('stops when GitHub refuses, instead of reporting the settings as missing', () => {
    const { status, stderr } = doctorWithGh(
      `echo 'gh: Resource not accessible (HTTP 403)' >&2; exit 1`
    );

    expect(status).toBe(1);
    expect(stderr).toContain('gh auth login');
    expect(stderr).not.toContain('FAIL');
  });
});
