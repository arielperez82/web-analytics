import {
  type APIRequestContext,
  type BrowserContext,
  expect,
  test,
} from '@playwright/test';

import { sessionCookie } from '../../apps/dashboard/src/test/session-cookie';
import { visit } from '../../packages/adopt/src/adapters';
import { checkSignIn } from '../../packages/adopt/src/doctor-sign-in';
import { startFakeIngestion } from '../../testing/browser/fake-ingestion';
import { startFakeUpstash } from '../../testing/browser/fake-upstash';

const INGESTION_PORT = 3105;
const UPSTASH_PORT = 3106;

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

const sendAnonymousHit = async (
  request: APIRequestContext,
  forwardedFor: string
): Promise<number> => {
  const answer = await request.post('/api/tracking', {
    headers: {
      origin: 'https://tracked.example',
      'user-agent': 'worker-acceptance',
      'x-forwarded-for': forwardedFor,
    },
    data: { action: 'page_hit', payload: { id_mode: 'anonymous' } },
  });
  return answer.status();
};

test('the Worker counts one visitor once, whatever address they claim in x-forwarded-for', async ({
  request,
}) => {
  const ingestion = await startFakeIngestion(INGESTION_PORT);
  const upstash = await startFakeUpstash(UPSTASH_PORT);
  try {
    expect(await sendAnonymousHit(request, '203.0.113.7')).toBe(202);
    expect(await sendAnonymousHit(request, '198.51.100.9')).toBe(202);

    const visitors = ingestion
      .events()
      .map(({ payload }) => payload?.['visitor_id']);
    expect(visitors).toEqual([
      expect.stringMatching(/^[0-9a-f]{16}$/),
      visitors[0],
    ]);
  } finally {
    await Promise.all([ingestion.stop(), upstash.stop()]);
  }
});

test('the check that follows a deploy passes the real Worker, and not one whose address is another', async ({
  baseURL,
}) => {
  const address = String(baseURL);
  const statuses = async (at: string) =>
    (await checkSignIn({ address: at, visit })).map(({ name, status }) => [
      name,
      status,
    ]);

  expect(await statuses(address)).toEqual([
    ['sign-in page', 'ok'],
    ['sign-in with Google', 'ok'],
  ]);
  expect(await statuses(address.replace('localhost', '127.0.0.1'))).toEqual([
    ['sign-in page', 'ok'],
    ['sign-in with Google', 'fail'],
  ]);
});
