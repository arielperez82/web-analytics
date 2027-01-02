import { describe, expect, it } from 'vitest';

import { runCli } from './cli.ts';
import { type Binding, fakeCloudflare } from './fake-cloudflare.ts';

const COMMIT = 'c'.repeat(40);
const REPO = 'someone/site';
const SETTINGS_PATH = `/client/v4/accounts/${'0a'.repeat(16)}/workers/scripts/site-dashboard/settings`;

const env = {
  GITHUB_REPOSITORY: REPO,
  CLOUDFLARE_ACCOUNT_ID: '0a'.repeat(16),
  CLOUDFLARE_API_TOKEN: 'secret-token',
  DASHBOARD_WORKER: 'site-dashboard',
  DASHBOARD_URL: 'https://stats.example.com',
};

const secret = (name: string): Binding => ({ name, type: 'secret_text' });
const plain = (name: string, text: string): Binding => ({
  name,
  text,
  type: 'plain_text',
});

const settings = [
  'NEXTAUTH_URL',
  'NEXTAUTH_SECRET',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'ALLOWED_EMAILS',
].map(secret);

const deployed = [
  { name: 'ASSETS', type: 'assets' },
  ...settings,
] as const satisfies readonly Binding[];

const markedBy = (repo: string): readonly Binding[] => [
  ...deployed,
  plain('DEPLOYING_REPO', repo),
  plain('DEPLOYED_COMMIT', 'd'.repeat(40)),
];

const guard = async ({
  bindings = markedBy(REPO),
  status,
  takeOverFrom = '',
  changes = {},
}: {
  readonly bindings?: readonly Binding[];
  readonly status?: number;
  readonly takeOverFrom?: string;
  readonly changes?: Readonly<Record<string, string>>;
}) => {
  const asked = new Set<string>();
  const result = await runCli({
    args: ['guard', 'dashboard', `--take-over-from=${takeOverFrom}`],
    env: { ...env, ...changes },
    files: {
      read: path =>
        path === 'dashboard/web-analytics.pin' ? `${COMMIT}\n` : undefined,
      list: () => [],
      write: () => undefined,
    },
    github: () => Promise.resolve(undefined),
    listRemoteTag: () => Promise.resolve(''),
    visit: () => Promise.resolve({ status: 404, body: '' }),
    connect: ({ host, token }) => {
      asked.add(`${host} ${token}`);
      return fakeCloudflare({
        path: SETTINGS_PATH,
        bindings,
        ...(status === undefined ? {} : { status }),
      });
    },
  });
  return { ...result, asked: [...asked] };
};

describe('guard dashboard', () => {
  it('lets a repo update its own dashboard, and says which Worker that is', async () => {
    const { exitCode, output, asked } = await guard({});

    expect(exitCode).toBe(0);
    expect(output).toContain('Worker "site-dashboard"');
    expect(output).toContain(`${REPO} may deploy ${COMMIT}`);
    expect(output).toContain('d'.repeat(40));
    expect(asked).toEqual(['https://api.cloudflare.com secret-token']);
  });

  it('lets a first deploy replace the empty Worker that setting its secrets made', async () => {
    const { exitCode, output } = await guard({ bindings: settings });

    expect(exitCode).toBe(0);
    expect(output).toContain('as its first deploy');
    expect(output).toContain('cannot see whether code already runs there');
  });

  it('counts settings kept as plain text, as the Cloudflare dashboard can, as settings', async () => {
    const { exitCode, output } = await guard({
      bindings: settings.map(({ name }) => plain(name, 'x')),
    });

    expect(exitCode).toBe(0);
    expect(output).toContain('first deploy');
  });

  it('warns that an unmarked Worker without the settings may be something else', async () => {
    const { exitCode, output } = await guard({ bindings: [secret('API_KEY')] });

    expect(exitCode).toBe(1);
    expect(output).toContain('Set NEXTAUTH_URL.');
    expect(output).toContain('not made for the dashboard, use another name');
  });

  it('stops before the Worker exists, and says what to do first', async () => {
    const { exitCode, output } = await guard({ status: 404 });

    expect(exitCode).toBe(1);
    expect(output).toMatch(
      /no Worker.*check DASHBOARD_WORKER.*wrangler secret put/
    );
  });

  it('stops at a Worker that another repo deployed', async () => {
    const { exitCode, output } = await guard({
      bindings: markedBy('other/site'),
    });

    expect(exitCode).toBe(1);
    expect(output).toContain('other/site deployed this Worker');
  });

  it('keeps a made-up owner on one line, where GitHub cannot take it for a command', async () => {
    const { output } = await guard({
      bindings: markedBy('x\n::error::made up'),
    });

    expect(output).not.toMatch(/^::error::/m);
  });

  it('stops at a Worker that is in use and does not say who deployed it', async () => {
    const { exitCode, output } = await guard({ bindings: deployed });

    expect(exitCode).toBe(1);
    expect(output).toContain('unmarked');
  });

  it.each([
    ['other/site', markedBy('other/site')],
    ['unmarked', deployed],
  ])(
    'takes over from %s when told to, and from nobody else',
    async (owner, bindings) => {
      const named = await guard({ bindings, takeOverFrom: owner });
      const another = await guard({ bindings, takeOverFrom: 'third/site' });

      expect(named.exitCode).toBe(0);
      expect(another.exitCode).toBe(1);
    }
  );

  it.each(settings.map(({ name }) => name))(
    'stops when %s is not set on the Worker, where nobody could sign in',
    async name => {
      const { exitCode, output } = await guard({
        bindings: markedBy(REPO).filter(binding => binding.name !== name),
      });

      expect(exitCode).toBe(1);
      expect(output).toContain(name);
    }
  );

  it('accepts a list of domains in place of addresses', async () => {
    const { exitCode } = await guard({
      bindings: markedBy(REPO).map(binding =>
        binding.name === 'ALLOWED_EMAILS'
          ? secret('ALLOWED_EMAIL_DOMAINS')
          : binding
      ),
    });

    expect(exitCode).toBe(0);
  });

  it.each(['DASHBOARD_DEV_LOGIN', 'NODE_ENV'])(
    'stops when %s is set on the Worker, which could open the login without a password',
    async name => {
      const asSecret = await guard({
        bindings: [...markedBy(REPO), secret(name)],
      });
      const asText = await guard({
        bindings: [...settings, plain(name, '1')],
      });

      expect(asSecret.exitCode).toBe(1);
      expect(asText.exitCode).toBe(1);
      expect(asText.output).toContain(`Remove ${name}`);
    }
  );

  it.each([200, 401, 403, 500])(
    'stops when Cloudflare answers %i without the settings',
    async status => {
      const { exitCode, output } = await guard({ status });

      expect(exitCode).toBe(1);
      expect(output).toContain('Cloudflare');
      expect(output).not.toContain('secret-token');
    }
  );

  it.each([
    ['CLOUDFLARE_ACCOUNT_ID', 'my account'],
    ['CLOUDFLARE_ACCOUNT_ID', `${'0a'.repeat(15)}/x`],
    ['DASHBOARD_WORKER', 'site; rm -rf .'],
    ['DASHBOARD_WORKER', '../other'],
    ['DASHBOARD_WORKER', 'Site'],
    ['DASHBOARD_URL', 'http://stats.example.com'],
    ['DASHBOARD_URL', 'stats.example.com'],
    ['DASHBOARD_URL', 'https://stats.example.com/login'],
    ['DASHBOARD_URL', 'https://user:pass@stats.example.com'],
  ])('refuses %s %j before asking Cloudflare', async (name, value) => {
    const { exitCode, output, asked } = await guard({
      changes: { [name]: value },
    });

    expect(exitCode).toBe(1);
    expect(output).toContain(name);
    expect(asked).toEqual([]);
  });

  it.each(Object.keys(env))('stops when %s is empty', async name => {
    const { exitCode, output } = await guard({ changes: { [name]: '' } });

    expect(exitCode).toBe(1);
    expect(output).toContain(`${name} is not set`);
  });
});
