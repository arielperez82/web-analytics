/* eslint-disable security/detect-non-literal-fs-filename, sonarjs/no-os-command-from-path -- temporary directories, and git and pnpm from the PATH of whoever runs the tests */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { filesIn, tagsOf } from './adapters.ts';
import { resolvePin } from './resolve-pin.ts';

const scratchDir = (): string => mkdtempSync(join(tmpdir(), 'adopt-'));

const environmentOutsideGitHooks = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
);

const git = (cwd: string, ...args: readonly string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args],
    { cwd, encoding: 'utf8', env: environmentOutsideGitHooks }
  ).trim();

const remoteWithTags = () => {
  const dir = scratchDir();
  git(dir, 'init', '--quiet', '--initial-branch=release');
  git(dir, 'commit', '--quiet', '--allow-empty', '--message=first');
  git(dir, 'tag', 'analytics-v1');
  git(dir, 'tag', '--annotate', '--message=second', 'analytics-v2');
  return { url: dir, commit: git(dir, 'rev-parse', 'HEAD') };
};

describe('tagsOf', () => {
  it.each(['analytics-v1', 'analytics-v2'])(
    'finds the commit of %s in a real git remote',
    async ref => {
      const { url, commit } = remoteWithTags();

      await expect(
        resolvePin({ ref, listRemoteTag: tagsOf(url) })
      ).resolves.toBe(commit);
    }
  );

  it('fails when the remote cannot be read, instead of saying the tag is missing', async () => {
    const listRemoteTag = tagsOf(join(scratchDir(), 'nowhere'));

    await expect(
      resolvePin({ ref: 'analytics-v1', listRemoteTag })
    ).rejects.toThrow('Could not read the tags of');
  });
});

describe('filesIn', () => {
  it('reads back what it wrote and leaves no temporary file', () => {
    const dir = scratchDir();
    const files = filesIn(dir);

    files.write('tinybird.pin', 'one\n');
    files.write('tinybird.pin', 'two\n');

    expect(files.read('tinybird.pin')).toBe('two\n');
    expect(readFileSync(join(dir, 'tinybird.pin'), 'utf8')).toBe('two\n');
    expect(readdirSync(dir)).toEqual(['tinybird.pin']);
  });

  it('says nothing is there for a file that does not exist', () => {
    expect(filesIn(scratchDir()).read('package.json')).toBeUndefined();
  });

  it('fails on a path it cannot read, instead of treating it as missing', () => {
    expect(() => filesIn(tmpdir()).read('.')).toThrow();
  });
});
