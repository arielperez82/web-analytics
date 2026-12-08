import { expect, type Locator, type Page, test } from '@playwright/test';

import { type ApiRow, signIn, stubApi } from './support';

const rowsFor = (count: number): readonly ApiRow[] =>
  Array.from({ length: count }, (_, index) => ({
    step: index + 1,
    sessions: 900 - index * 7,
    percent_of_start: index === 0 ? 100 : 61 - index,
    percent_of_previous: index === 0 ? null : 77,
    dropped_sessions: index === 0 ? 0 : 13 + index,
    bar_percent: 100 - index * 9,
  }));

const funnelRows = (query: URLSearchParams): readonly ApiRow[] =>
  rowsFor(
    (JSON.parse(query.get('steps') ?? '[]') as readonly unknown[]).length
  );

const builtSteps = [
  { path: '/' },
  { path: '/pricing' },
  {
    events: [
      {
        op: 'starts_with',
        values: ['signup_', 'register_'],
        not: false,
        ignore_case: true,
      },
    ],
  },
];

const builder = (page: Page): Locator =>
  page.getByRole('region', { name: 'Build the funnel' });

const step = (page: Page, number: number): Locator =>
  builder(page).getByRole('group', { name: `Step ${number}`, exact: true });

const funnelItems = (page: Page): Locator =>
  page.getByRole('list', { name: 'Funnel steps' }).getByRole('listitem');

const stepsInUrl = (page: Page): unknown =>
  JSON.parse(new URL(page.url()).searchParams.get('steps') ?? 'null');

const buildFunnel = async (page: Page): Promise<void> => {
  await step(page, 1).getByLabel('Page path').fill('/');
  await step(page, 2).getByLabel('Step type').selectOption('Event matching');
  await step(page, 2).getByLabel('Match').selectOption('starts with');
  await step(page, 2).getByLabel('Values').fill('signup_, register_');
  await step(page, 2).getByLabel('Any case').check();
  await builder(page).getByRole('button', { name: 'Add a step' }).click();
  await step(page, 3).getByLabel('Page path').fill('/pricing');
  await builder(page).getByRole('button', { name: 'Move step 3 up' }).click();
  await builder(page).getByRole('button', { name: 'Show funnel' }).click();
};

const expectBuiltFunnel = async (page: Page): Promise<void> => {
  await expect(funnelItems(page)).toHaveCount(3);
  await expect(funnelItems(page).nth(1)).toContainText('/pricing');
  await expect(funnelItems(page).nth(2)).toContainText(
    'starts with signup_ or register_ (any case)'
  );
  await expect(step(page, 1).getByLabel('Page path')).toHaveValue('/');
  await expect(step(page, 2).getByLabel('Page path')).toHaveValue('/pricing');
  await expect(step(page, 3).getByLabel('Values')).toHaveValue(
    'signup_, register_'
  );
};

test('a funnel built on the page writes its steps to the URL and is shown', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await signIn(page);
  await page.goto('/funnels');

  await buildFunnel(page);

  await expect.poll(() => stepsInUrl(page)).toEqual(builtSteps);
  await expectBuiltFunnel(page);
  const query = api.requestsTo('funnel').at(-1);
  expect(JSON.parse(query?.get('steps') ?? 'null')).toEqual(builtSteps);
});

test('the link to a built funnel shows the same funnel after a reload and in a new page', async ({
  page,
  context,
}) => {
  await stubApi(page, { funnel: funnelRows });
  await signIn(page);
  await page.goto('/funnels');
  await buildFunnel(page);
  await expect.poll(() => stepsInUrl(page)).toEqual(builtSteps);

  await page.reload();
  await expectBuiltFunnel(page);

  const shared = await context.newPage();
  await stubApi(shared, { funnel: funnelRows });
  await shared.goto(page.url());
  await expectBuiltFunnel(shared);
});

test('the builder refuses a step that repeats the one before and leaves the URL alone', async ({
  page,
}) => {
  const api = await stubApi(page, { funnel: funnelRows });
  await signIn(page);
  await page.goto('/funnels');

  await step(page, 1).getByLabel('Page path').fill('/pricing');
  await step(page, 2).getByLabel('Page path').fill('/pricing/');
  await builder(page).getByRole('button', { name: 'Show funnel' }).click();

  await expect(builder(page).getByRole('alert')).toContainText(
    'a step may not repeat the step right before it'
  );
  expect(new URL(page.url()).searchParams.get('steps')).toBeNull();
  expect(api.requestsTo('funnel')).toHaveLength(0);
});

test('a refusal from the API is shown under the builder', async ({ page }) => {
  await stubApi(page, { funnel: funnelRows });
  await page.route('**/api/endpoints/funnel*', route =>
    route.fulfill({
      status: 400,
      json: { error: 'A funnel covers at most 366 days' },
    })
  );
  await signIn(page);
  await page.goto('/funnels');

  await step(page, 1).getByLabel('Page path').fill('/');
  await step(page, 2).getByLabel('Page path').fill('/pricing');
  await builder(page).getByRole('button', { name: 'Show funnel' }).click();

  await expect(
    page.getByText(/A funnel covers at most 366 days/)
  ).toBeVisible();
  await expect(step(page, 2).getByLabel('Page path')).toHaveValue('/pricing');
});

test('a builder with eight long steps does not scroll sideways on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const steps = Array.from({ length: 8 }, (_, index) =>
    index % 2 === 0
      ? {
          path: `/a-very-long-section-name/with-a-deep-path/step-${index + 1}`,
        }
      : {
          events: [
            {
              op: 'contains',
              values: ['a_very_long_event_name_that_keeps_going', 'another'],
              not: true,
              ignore_case: false,
            },
          ],
        }
  );
  await stubApi(page, { funnel: funnelRows });
  await signIn(page);
  await page.goto(
    `/funnels?compare=off&steps=${encodeURIComponent(JSON.stringify(steps))}`
  );

  await expect(
    builder(page).getByRole('group', { name: /^Step \d$/ })
  ).toHaveCount(8);
  await expect(
    builder(page).getByRole('button', { name: 'Add a step' })
  ).toBeDisabled();
  const overflow = await page.evaluate<number>(
    'document.documentElement.scrollWidth - document.documentElement.clientWidth'
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const panel = await builder(page).boundingBox();
  const boxes = await Promise.all(
    (await builder(page).locator('*').all()).map(child => child.boundingBox())
  );
  const spills = boxes.filter(
    box =>
      panel === null ||
      (box !== null &&
        box.width > 1 &&
        (box.x < panel.x - 0.5 ||
          box.x + box.width > panel.x + panel.width + 0.5))
  );
  expect(spills).toEqual([]);
});

test('steps are reordered from the keyboard and focus stays with the moved step', async ({
  page,
}) => {
  await stubApi(page, { funnel: funnelRows });
  await signIn(page);
  await page.goto(
    `/funnels?steps=${encodeURIComponent(JSON.stringify([{ path: '/a' }, { path: '/b' }, { path: '/c' }]))}`
  );

  await builder(page).getByRole('button', { name: 'Move step 3 up' }).focus();
  await page.keyboard.press('Enter');
  await expect(
    builder(page).getByRole('button', { name: 'Move step 2 up' })
  ).toBeFocused();
  await page.keyboard.press('Space');
  await expect(
    builder(page).getByRole('button', { name: 'Move step 1 down' })
  ).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(step(page, 1).getByLabel('Page path')).toBeFocused();
  await page.keyboard.press('Enter');

  await expect
    .poll(() => stepsInUrl(page))
    .toEqual([{ path: '/c' }, { path: '/a' }, { path: '/b' }]);
});

const seen =
  (column: string, values: readonly string[]) =>
  (query: URLSearchParams): readonly ApiRow[] =>
    values
      .filter(value =>
        value.toLowerCase().includes((query.get('search') ?? '').toLowerCase())
      )
      .map((value, index) => ({ [column]: value, sessions: 70 - index }));

const suggestions = {
  funnel: funnelRows,
  seen_page_paths: seen('pathname', ['/', '/pricing', '/pricing/team']),
  seen_event_names: seen('event', ['signup', 'signup_started', 'purchase']),
};

const listed = (page: Page): Locator =>
  page.getByRole('listbox').getByRole('option');

test('steps are picked from the pages and events seen on the site, from the keyboard', async ({
  page,
}) => {
  const api = await stubApi(page, suggestions);
  await signIn(page);
  await page.goto('/funnels');

  const path = step(page, 1).getByRole('combobox', { name: 'Page path' });
  await path.click();
  await path.pressSequentially('/pri');
  await expect(listed(page)).toHaveText(['/pricing', '/pricing/team']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(path).toHaveValue('/pricing/team');
  await expect(page.getByRole('listbox')).toBeHidden();

  await step(page, 2).getByLabel('Step type').selectOption('Event');
  const event = step(page, 2).getByRole('combobox', { name: 'Event name' });
  await event.focus();
  await event.pressSequentially('SIGN');
  await expect(listed(page)).toHaveText(['signup', 'signup_started']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(event).toHaveValue('signup');
  await page.keyboard.press('Enter');

  await expect
    .poll(() => stepsInUrl(page))
    .toEqual([{ path: '/pricing/team' }, { event: 'signup' }]);
  const asked = api.requestsTo('seen_event_names').at(-1);
  expect(asked?.get('search')).toBe('SIGN');
});

test('a page never seen on the site can still be typed in as a step', async ({
  page,
}) => {
  await stubApi(page, suggestions);
  await signIn(page);
  await page.goto('/funnels');

  const first = step(page, 1).getByRole('combobox', { name: 'Page path' });
  await first.focus();
  await first.pressSequentially('/pricing');
  await expect(listed(page)).toHaveText(['/pricing', '/pricing/team']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const second = step(page, 2).getByRole('combobox', { name: 'Page path' });
  await expect(second).toBeFocused();
  await second.pressSequentially('/brand-new');
  await page.keyboard.press('Enter');

  await expect
    .poll(() => stepsInUrl(page))
    .toEqual([{ path: '/pricing' }, { path: '/brand-new' }]);
  await expect(second).toHaveValue('/brand-new');
});
