import { expect, type Page, test } from '@playwright/test';

import {
  EMPTY_DASHBOARD_URL,
  FAKE_TINYBIRD_URL,
  READ_TOKEN,
} from '../../testing/browser/paste-in-dashboard';
import { submitSignIn } from './support';

test.use({ baseURL: EMPTY_DASHBOARD_URL });

const paste = async (
  page: Page,
  { name = 'Pasted site', token = READ_TOKEN } = {}
): Promise<void> => {
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('API address').fill(FAKE_TINYBIRD_URL);
  await page.getByLabel('Read token').fill(token);
  await page.getByRole('button', { name: 'Add project' }).click();
};

const picker = (page: Page) => page.getByRole('combobox', { name: 'Project' });

const pastedFigures = (page: Page) =>
  page.getByText('/only-in-the-pasted-workspace');

// Nobody has opened this dashboard's pages yet, so the first one is compiled while the viewer waits.
const openedWithFigures = (page: Page): Promise<void> =>
  expect(pastedFigures(page)).toBeVisible({ timeout: 30_000 });

test('a dashboard with no projects asks for one, shows its figures, and lets it be removed', async ({
  page,
}) => {
  await submitSignIn(page);
  await expect(page).toHaveURL(`${EMPTY_DASHBOARD_URL}/projects`);
  await expect(page.getByText('acceptance@example.com')).toBeVisible();
  const chart = page.waitForResponse(/\/api\/series\?.*project=pasted-/, {
    timeout: 60_000,
  });

  await paste(page);

  await openedWithFigures(page);
  expect((await chart).status()).toBe(200);
  await expect(picker(page).locator('option:checked')).toHaveText(
    'Pasted site'
  );
  await page.reload();
  await expect(pastedFigures(page)).toBeVisible();

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('link', { name: 'Add or remove projects' }).click();
  await paste(page, { name: 'Another site' });
  await expect(picker(page).locator('option')).toHaveText([
    'Pasted site',
    'Another site',
  ]);

  await page.goto('/projects');
  await page.getByRole('button', { name: 'Remove Pasted site' }).click();
  await expect(
    page.getByRole('button', { name: 'Remove Pasted site' })
  ).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to the dashboard' }).click();
  await expect(picker(page).locator('option')).toHaveText(['Another site']);
});

test('the pasted token reaches neither the page, its scripts nor any address', async ({
  page,
  context,
}) => {
  const urls: string[] = [];
  page.on('request', request => urls.push(request.url()));
  await submitSignIn(page);
  await paste(page);
  await openedWithFigures(page);

  const html = (await (await page.reload())?.text()) ?? '';
  const readable = await page.evaluate<string>('document.cookie');
  const held = (await context.cookies()).filter(({ name }) =>
    name.startsWith('project.')
  );

  expect(html).toContain('Pasted site');
  expect(html).not.toContain(READ_TOKEN);
  expect(html).not.toContain(FAKE_TINYBIRD_URL);
  expect(urls.join('\n')).not.toContain(READ_TOKEN);
  expect(readable).not.toContain('project.');
  expect(held).toHaveLength(1);
  expect(held[0]).toMatchObject({
    httpOnly: true,
    sameSite: 'Lax',
    expires: -1,
  });
  expect(held[0]?.value).not.toContain(READ_TOKEN);
});

test('the token cannot be read on the screen as it is pasted', async ({
  page,
}) => {
  await submitSignIn(page);

  await expect(page.getByLabel('Read token')).toHaveCSS(
    '-webkit-text-security',
    'disc'
  );
});

test('no other site can show the dashboard in a frame', async ({ page }) => {
  const headers = (await page.request.get('/login')).headers();

  expect(headers['content-security-policy']).toBe("frame-ancestors 'none'");
});

test('a token the workspace refuses is not kept, and the form says so', async ({
  page,
  context,
}) => {
  await submitSignIn(page);

  await paste(page, { token: 'p.someone-elses-token' });

  await expect(page.locator('main').getByRole('alert')).toContainText(
    'does not accept that token'
  );
  expect(
    (await context.cookies()).filter(({ name }) => name.startsWith('project.'))
  ).toEqual([]);
});

test('signing out forgets what was pasted', async ({ page, context }) => {
  await submitSignIn(page);
  await paste(page);
  await openedWithFigures(page);

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);

  expect(
    (await context.cookies()).filter(({ name }) => name.startsWith('project.'))
  ).toEqual([]);
  await submitSignIn(page);
  await expect(page).toHaveURL(`${EMPTY_DASHBOARD_URL}/projects`);
});

test('a project left behind by a sign-out that could not clean up does not come back with the next sign-in', async ({
  page,
  context,
}) => {
  await submitSignIn(page);
  await paste(page);
  await openedWithFigures(page);
  await page.route('**/api/projects', route => route.abort());

  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);

  expect(
    (await context.cookies()).filter(({ name }) => name.startsWith('project.'))
  ).toHaveLength(1);
  await submitSignIn(page);
  await expect(page).toHaveURL(`${EMPTY_DASHBOARD_URL}/projects`);

  await page.unroute('**/api/projects');
  await paste(page, { name: 'Added afterwards' });
  await openedWithFigures(page);
  expect(
    (await context.cookies()).filter(({ name }) => name.startsWith('project.'))
  ).toHaveLength(1);
});

test('a project is added only by a request a form elsewhere could not send', async ({
  page,
  context,
}) => {
  await submitSignIn(page);

  const answer = await page.request.post('/api/projects', {
    headers: { 'Content-Type': 'text/plain' },
    data: JSON.stringify({
      name: 'x',
      host: FAKE_TINYBIRD_URL,
      token: READ_TOKEN,
    }),
  });

  expect(answer.status()).toBe(400);
  expect(
    (await context.cookies()).filter(({ name }) => name.startsWith('project.'))
  ).toEqual([]);
});

test('the projects page sends someone who is not signed in to sign in first', async ({
  page,
}) => {
  await page.goto('/projects');

  await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fprojects/);
  const refused = await page.request.post('/api/projects', {
    data: { name: 'x', host: FAKE_TINYBIRD_URL, token: READ_TOKEN },
  });
  expect(refused.status()).toBe(401);
  expect((await page.request.get('/api/series?metric=visitors')).status()).toBe(
    401
  );
});
