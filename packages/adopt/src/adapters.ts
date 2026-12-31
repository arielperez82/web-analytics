/* eslint-disable security/detect-non-literal-fs-filename -- paths are fixed file names under the repo being set up */
import { execFile } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { type Files } from './cli.ts';
import { type ListRemoteTag } from './resolve-pin.ts';

const run = promisify(execFile);

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

export const tagsOf =
  (url: string): ListRemoteTag =>
  async tag => {
    try {
      const { stdout } = await run('git', [
        'ls-remote',
        '--tags',
        url,
        `refs/tags/${tag}`,
        `refs/tags/${tag}^{}`,
      ]);
      return stdout;
    } catch (cause) {
      throw new Error(`Could not read the tags of ${url}.`, { cause });
    }
  };

export const filesIn = (dir: string): Files => ({
  read: path => {
    try {
      return readFileSync(join(dir, path), 'utf8');
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  },
  write: (path, content) => {
    const target = join(dir, path);
    const temporary = `${target}.${String(process.pid)}.tmp`;
    writeFileSync(temporary, content);
    renameSync(temporary, target);
  },
});
