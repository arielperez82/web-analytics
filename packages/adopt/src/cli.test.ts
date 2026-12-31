import { describe, expect, it } from 'vitest';

import { type Files, runCli } from './cli.ts';

const COMMIT = 'c'.repeat(40);

type Repo = Readonly<Record<string, string>>;

const fakeRepo = (initial: Repo) => {
  const stored = new Map(Object.entries(initial));
  const files: Files = {
    read: path => stored.get(path),
    write: (path, content) => {
      stored.set(path, content);
    },
  };
  return { files, stored };
};

const run = async ({
  args,
  repo = {},
}: {
  readonly args: readonly string[];
  readonly repo?: Repo;
}) => {
  const { files, stored } = fakeRepo(repo);
  const result = await runCli({
    args,
    files,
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
    expect(repo).toEqual({ 'tinybird.pin': `${COMMIT}\n` });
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
    expect(repo).not.toHaveProperty('tinybird.pin');
  });

  it('pins a repo that is both to one commit', async () => {
    const { repo } = await run({
      args: ['pin', 'analytics-v1', '--client', '--deployer'],
      repo: { 'package.json': '{}' },
    });

    expect(repo['tinybird.pin']).toBe(`${COMMIT}\n`);
    expect(repo['package.json']).toContain(COMMIT);
  });

  it('changes nothing when the tag does not exist', async () => {
    const { exitCode, repo, output } = await run({
      args: ['pin', 'analytics-v2', '--deployer'],
      repo: { 'tinybird.pin': 'before\n' },
    });

    expect(exitCode).toBe(1);
    expect(output).toContain('no tag analytics-v2');
    expect(repo).toEqual({ 'tinybird.pin': 'before\n' });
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
