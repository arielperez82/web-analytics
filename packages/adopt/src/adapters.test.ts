/* eslint-disable security/detect-non-literal-fs-filename, sonarjs/no-os-command-from-path -- temporary directories, and git and pnpm from the PATH of whoever runs the tests */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { connectTo, filesIn, tagsOf, visit } from './adapters.ts';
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

  it('makes the directory of a file it writes', () => {
    const files = filesIn(scratchDir());

    files.write('tinybird/web-analytics.pin', 'one\n');

    expect(files.read('tinybird/web-analytics.pin')).toBe('one\n');
  });

  it('says nothing is there for a file that does not exist', () => {
    expect(filesIn(scratchDir()).read('package.json')).toBeUndefined();
  });

  it('lists the files of a directory, and none for one that does not exist', () => {
    const files = filesIn(scratchDir());
    files.write('deploy.yml', 'jobs: {}\n');

    expect(files.list('.')).toEqual(['deploy.yml']);
    expect(files.list('.github/workflows')).toEqual([]);
  });

  it('fails on a path it cannot read, instead of treating it as missing', () => {
    expect(() => filesIn(tmpdir()).read('.')).toThrow();
  });
});

const withServer = async (
  respond: { readonly status: number; readonly body: string },
  check: (host: string, seen: () => readonly string[]) => Promise<void>
) => {
  const seen = new Set<string>();
  const server = createServer((request, response) => {
    seen.add(
      `${request.method ?? ''} ${request.url ?? ''} ${request.headers.authorization ?? ''}`
    );
    response.writeHead(respond.status).end(respond.body);
  });
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  try {
    await check(`http://127.0.0.1:${String(port)}`, () => [...seen]);
  } finally {
    server.close();
  }
};

describe('connectTo', () => {
  it('asks the host with the token and gives back the status and the body', async () => {
    await withServer(
      { status: 404, body: '{"error":"none"}' },
      async (host, seen) => {
        const answer = await connectTo({ host, token: 'secret' })({
          path: '/v0/x?a=b',
        });

        expect(answer).toEqual({ status: 404, body: { error: 'none' } });
        expect(seen()).toEqual(['GET /v0/x?a=b Bearer secret']);
      }
    );
  });

  it('gives back text that is not JSON as it is', async () => {
    await withServer(
      { status: 403, body: 'Invalid token\n' },
      async (host, seen) => {
        const answer = await connectTo({ host, token: 'secret' })({
          path: '/v0/events',
          method: 'POST',
        });

        expect(answer).toEqual({ status: 403, body: 'Invalid token\n' });
        expect(seen()).toEqual(['POST /v0/events Bearer secret']);
      }
    );
  });

  it.each([
    'http://api.example.test',
    'api.example.test',
    'ftp://127.0.0.1',
    '',
  ])(
    'does not send a token to %j, which is neither https nor this machine',
    host => {
      expect(() => connectTo({ host, token: 'secret' })).toThrow(
        'TINYBIRD_HOST must be an https URL'
      );
    }
  );

  it('does not put the token in the error when the host cannot be reached', async () => {
    const ask = connectTo({ host: 'http://127.0.0.1:1', token: 'secret' });

    await expect(ask({ path: '/v0/x' })).rejects.toThrow(
      'Could not reach http://127.0.0.1:1'
    );
    await expect(ask({ path: '/v0/x' })).rejects.not.toThrow('secret');
  });
});

describe('visit', () => {
  it('opens a page without a token, and does not follow where it points', async () => {
    await withServer({ status: 302, body: '' }, async (host, seen) => {
      const answer = await visit(`${host}/login`);

      expect(answer).toEqual({ status: 302, body: '' });
      expect(seen()).toEqual(['GET /login ']);
    });
  });

  it('says a page it cannot reach is not there, as a new address takes a while to work', async () => {
    await expect(visit('http://127.0.0.1:1/login')).resolves.toEqual({
      status: 0,
      body: '',
    });
  });
});
