import { describe, expect, inject, it } from 'vitest';

import { addProject } from '../../apps/dashboard/src/lib/add-project';

describe('a token pasted into the dashboard, as the workspace itself answers for it', () => {
  const env = inject('tinybird');

  const tokenNamed = async (wanted: string): Promise<string> => {
    const response = await fetch(`${env.host}/v0/tokens`, {
      headers: { Authorization: `Bearer ${env.token}` },
    });
    const { tokens } = (await response.json()) as {
      tokens: readonly { name: string; token: string }[];
    };
    const found = tokens.find(({ name }) => name === wanted)?.token;
    if (found === undefined) throw new Error(`no ${wanted} token`);
    return found;
  };

  const paste = (token: string) =>
    addProject(
      {
        body: { name: 'Pasted', host: env.host, token },
        email: 'owner@example.com',
        signIn: 'acceptance-sign-in',
        cookies: [],
      },
      {
        env: { NEXTAUTH_SECRET: 'acceptance-secret' },
        newId: () => 'pasted-1a2b3c4d',
        fetch: (url, init) => fetch(url, init),
      }
    );

  it('is taken when it is the read-only dashboard token', async () => {
    expect(await paste(await tokenNamed('dashboard'))).toMatchObject({
      status: 201,
      body: { id: 'pasted-1a2b3c4d' },
    });
  });

  it('is refused when it is an admin token', async () => {
    const { status, body, cookie } = await paste(env.token);

    expect(status).toBe(422);
    expect(JSON.stringify(body)).toContain('admin token');
    expect(cookie).toBeUndefined();
  });

  it.each([
    ['only sends events', () => tokenNamed('tracker')],
    ['the workspace does not know', () => Promise.resolve('p.unknown')],
  ])('is refused when it %s', async (_label, token) => {
    const { status, body, cookie } = await paste(await token());

    expect(status).toBe(422);
    expect(JSON.stringify(body)).toContain('does not accept');
    expect(cookie).toBeUndefined();
  });
});
