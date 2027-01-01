import { type BrowserContext, expect, test } from '@playwright/test';

import { sessionCookie } from '../../apps/dashboard/src/test/session-cookie';

const signedIn = async (context: BrowserContext, baseURL = '') => {
  const value = await sessionCookie({
    email: 'acceptance@example.com',
    secret: 'worker-acceptance-secret',
  });
  await context.addCookies([
    {
      name: 'next-auth.session-token',
      value,
      url: baseURL,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
};

test('the Worker sends a stranger to sign in, and offers Google and no development login', async ({
  page,
}) => {
  const answer = await page.goto('/');

  expect(answer?.headers()['content-security-policy']).toBe(
    "frame-ancestors 'none'"
  );
  await expect(page).toHaveURL(/\/login/);
  await expect(
    page.getByRole('button', { name: 'Sign in with Google' })
  ).toBeVisible();
  const providers: unknown = await (
    await page.request.get('/api/auth/providers')
  ).json();
  expect(providers).toEqual({ google: expect.anything() });
});

test('the Worker reads a workspace and shows its figures, also with a filter', async ({
  page,
  context,
  baseURL,
}) => {
  await signedIn(context, baseURL);

  await page.goto('/');
  await expect(page.getByText('/only-in-the-pasted-workspace')).toBeVisible();

  await page.goto('/?device=desktop');
  await expect(page.getByText('/only-in-the-pasted-workspace')).toBeVisible();
});

test('the Worker takes pasted projects for Tinybird itself only', async ({
  page,
  context,
  baseURL,
}) => {
  await signedIn(context, baseURL);

  const answer = await page.request.post('/api/projects', {
    data: { name: 'x', host: 'http://127.0.0.1:3103', token: 'p.x' },
  });

  expect(answer.status()).toBe(400);
  expect(await answer.text()).toContain('API address');
});
