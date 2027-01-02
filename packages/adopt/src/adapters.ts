/* eslint-disable security/detect-non-literal-fs-filename -- paths are fixed file names under the repo being set up */
import { execFile } from 'node:child_process';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import {
  type AskGithub,
  type Files,
  type Ports,
  type Visit,
} from './cli-ports.ts';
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
  list: path => {
    try {
      return readdirSync(join(dir, path));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  },
  write: (path, content) => {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    const temporary = `${target}.${String(process.pid)}.tmp`;
    writeFileSync(temporary, content);
    renameSync(temporary, target);
  },
});

const isLocal = ({ protocol, hostname }: URL): boolean =>
  protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(hostname);

const workspaceUrl = (host: string): string => {
  const url = URL.canParse(host) ? new URL(host) : undefined;
  if (url === undefined || !(url.protocol === 'https:' || isLocal(url))) {
    throw new Error(
      'TINYBIRD_HOST must be an https URL, such as https://api.eu-west-1.aws.tinybird.co.'
    );
  }
  return url.origin;
};

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export const connectTo: Ports['connect'] = ({ host, token }) => {
  const origin = workspaceUrl(host);
  return async ({ path, method = 'GET' }) => {
    try {
      const response = await fetch(`${origin}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(30_000),
      });
      return { status: response.status, body: parsed(await response.text()) };
    } catch (cause) {
      throw new Error(`Could not reach ${origin}.`, { cause });
    }
  };
};

export const visit: Visit = async url => {
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
    return { status: response.status, body: parsed(await response.text()) };
  } catch {
    return { status: 0, body: '' };
  }
};

const isNotFound = (error: unknown): boolean =>
  error instanceof Error &&
  'stderr' in error &&
  String(error.stderr).includes('HTTP 404');

export const githubOf =
  (dir: string): AskGithub =>
  async path => {
    try {
      const { stdout } = await run(
        'gh',
        ['api', `repos/{owner}/{repo}${path}`],
        {
          cwd: dir,
        }
      );
      return JSON.parse(stdout) as unknown;
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw new Error(
        'Could not ask GitHub: sign in with gh auth login as someone who can read the repo settings.',
        { cause: error }
      );
    }
  };
