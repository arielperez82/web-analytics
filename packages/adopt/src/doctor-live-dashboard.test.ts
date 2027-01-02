import { describe, expect, it } from 'vitest';

import { runCli } from './cli.ts';
import { type Visit } from './cli-ports.ts';
import { type Binding, fakeCloudflare } from './fake-cloudflare.ts';

const COMMIT = 'c'.repeat(40);
const REPO = 'someone/site';
const ACCOUNT = '0a'.repeat(16);
const ADDRESS = 'https://stats.example.com';

const bindings = (commit = COMMIT, repo = REPO): readonly Binding[] => [
  { name: 'ASSETS', type: 'assets' },
  ...[
    'NEXTAUTH_URL',
    'NEXTAUTH_SECRET',
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'ALLOWED_EMAILS',
  ].map(name => ({ name, type: 'secret_text' })),
  { name: 'DEPLOYING_REPO', type: 'plain_text', text: repo },
  { name: 'DEPLOYED_COMMIT', type: 'plain_text', text: commit },
];

const google = (callbackUrl: string) => ({
  id: 'google',
  name: 'Google',
  type: 'oauth',
  signinUrl: `${ADDRESS}/api/auth/signin/google`,
  callbackUrl,
});

const PAGES = {
  [`${ADDRESS}/login`]: { status: 200, body: '<html></html>' },
  [`${ADDRESS}/api/auth/providers`]: {
    status: 200,
    body: { google: google(`${ADDRESS}/api/auth/callback/google`) },
  },
};

const doctor = ({
  live = bindings(),
  pages = {},
  status,
}: {
  readonly live?: readonly Binding[];
  readonly pages?: Readonly<Record<string, Awaited<ReturnType<Visit>>>>;
  readonly status?: number;
}) =>
  runCli({
    args: ['doctor', 'live-dashboard'],
    env: {
      GITHUB_REPOSITORY: REPO,
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      CLOUDFLARE_API_TOKEN: 'secret-token',
      DASHBOARD_WORKER: 'site-dashboard',
      DASHBOARD_URL: `${ADDRESS}/`,
    },
    files: {
      read: path =>
        path === 'dashboard/web-analytics.pin' ? COMMIT : undefined,
      list: () => [],
      write: () => undefined,
    },
    github: () => Promise.resolve(undefined),
    listRemoteTag: () => Promise.resolve(''),
    connect: () =>
      fakeCloudflare({
        path: `/client/v4/accounts/${ACCOUNT}/workers/scripts/site-dashboard/settings`,
        bindings: live,
        ...(status === undefined ? {} : { status }),
      }),
    visit: url =>
      Promise.resolve({ ...PAGES, ...pages }[url] ?? { status: 404, body: '' }),
  });

const failed = (output: string): readonly string[] =>
  output.split('\n').flatMap(line => /^FAIL {2}([^:]+):/.exec(line)?.[1] ?? []);

describe('doctor live-dashboard', () => {
  it('passes when the pinned commit is live and people can sign in at its address', async () => {
    const { exitCode, output } = await doctor({});

    expect(failed(output)).toEqual([]);
    expect(exitCode).toBe(0);
    expect(output).toContain(`${REPO} at ${COMMIT} is live`);
  });

  it.each([
    ['another commit', bindings('d'.repeat(40))],
    ['another repo', bindings(COMMIT, 'other/site')],
    ['no marker', bindings().filter(({ type }) => type !== 'plain_text')],
  ])('fails when what is live has %s', async (_, live) => {
    const { exitCode, output } = await doctor({ live });

    expect(exitCode).toBe(1);
    expect(failed(output)).toEqual(['live commit']);
  });

  it('fails when the Worker is gone', async () => {
    const { exitCode, output } = await doctor({ status: 404 });

    expect(exitCode).toBe(1);
    expect(failed(output)).toContain('live commit');
  });

  it('fails when a setting is missing', async () => {
    const { output } = await doctor({
      live: bindings().filter(({ name }) => name !== 'NEXTAUTH_SECRET'),
    });

    expect(failed(output)).toEqual(['dashboard settings']);
  });

  it.each([302, 404, 500])(
    'fails when the sign-in page answers %i',
    async status => {
      const { output } = await doctor({
        pages: { [`${ADDRESS}/login`]: { status, body: '' } },
      });

      expect(failed(output)).toEqual(['sign-in page']);
    }
  );

  it.each([
    [
      'another address',
      { google: google('https://old.example/api/auth/callback/google') },
    ],
    [
      'an address that only starts like it',
      { google: google(`${ADDRESS}.evil.example/api/auth/callback/google`) },
    ],
    [
      'a path that is not the one Google calls',
      { google: google(`${ADDRESS}/`) },
    ],
    ['no Google', {}],
    [
      'the development login beside it',
      {
        google: google(`${ADDRESS}/api/auth/callback/google`),
        credentials: { id: 'credentials' },
      },
    ],
    ['a page in place of the list', '<html></html>'],
  ])('fails a sign-in with %s', async (_, body) => {
    const { output } = await doctor({
      pages: { [`${ADDRESS}/api/auth/providers`]: { status: 200, body } },
    });

    expect(failed(output)).toEqual(['sign-in with Google']);
  });

  it.each([
    [0, 'cannot be reached'],
    [403, 'answered 403'],
    [500, 'answered 500'],
  ])(
    'when the list of sign-ins answers %i, says so and blames no setting',
    async (status, finding) => {
      const { output } = await doctor({
        pages: { [`${ADDRESS}/api/auth/providers`]: { status, body: '' } },
      });

      expect(failed(output)).toEqual(['sign-in with Google']);
      expect(output).toContain(`${ADDRESS}/api/auth/providers ${finding}.`);
      expect(output).not.toContain('must offer Google');
    }
  );

  const PASTED = 'https://gocspx-pasted\n::error::made up';

  it.each([
    ['address', { google: { ...google(PASTED), signinUrl: PASTED } }],
    ['list without Google', { other: google(PASTED) }],
    ['page', PASTED],
  ])(
    'does not print a wrong %s, which may hold a secret that was set by mistake',
    async (_, body) => {
      const { output } = await doctor({
        pages: { [`${ADDRESS}/api/auth/providers`]: { status: 200, body } },
      });

      expect(failed(output)).toEqual(['sign-in with Google']);
      expect(output).not.toContain('gocspx-pasted');
      expect(output).not.toContain('made up');
    }
  );

  it('says which address to register with Google and to set', async () => {
    const { output } = await doctor({
      pages: {
        [`${ADDRESS}/api/auth/providers`]: {
          status: 200,
          body: {
            google: google('https://old.example/api/auth/callback/google'),
          },
        },
      },
    });

    expect(output).toContain(`NEXTAUTH_URL must be ${ADDRESS}`);
  });
});
