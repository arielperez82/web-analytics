import { expect, test } from '@playwright/test';

import { signIn, stubApi } from './support';

const emptyOverview = {
  visitor_counts: [],
  engagement: [],
  series: [],
  top_locations: [],
  top_devices: [],
  top_browsers: [],
  top_pages: [],
  top_sources: [],
  channels: [],
};

test('a goal shows the summary headline and each channel as the API returned them', async ({
  page,
}) => {
  const api = await stubApi(page, {
    ...emptyOverview,
    conversion_summary: [
      {
        conversions: 70,
        sessions: 900,
        denominator: 900,
        conversion_rate_percent: 7.5,
      },
    ],
    conversions: [
      {
        channel: 'Paid',
        sessions: 100,
        denominator: 100,
        conversions: 9,
        conversion_rate_percent: 8.5,
      },
      {
        channel: 'Organic',
        sessions: 300,
        denominator: 300,
        conversions: 40,
        conversion_rate_percent: 12.7,
      },
    ],
  });
  await signIn(page);

  const panel = page.locator('section.panel', { hasText: 'Signed up' });
  await expect(panel.getByRole('heading')).toHaveText(
    'Signed up · /welcome/done'
  );
  await expect(
    panel.getByText('70 of 900 sessions converted (7.5%)')
  ).toBeVisible();
  const rows = panel.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveText('Paid10098.5%');
  await expect(rows.nth(1)).toHaveText('Organic3004012.7%');
  expect(api.requestsTo('conversions')[0]?.get('goal_path')).toBe(
    '/welcome/done'
  );
  expect(api.requestsTo('conversion_summary')[0]?.get('goal_path')).toBe(
    '/welcome/done'
  );
});

test('a goal is asked for under the filters the viewer has chosen', async ({
  page,
}) => {
  const api = await stubApi(page, {
    ...emptyOverview,
    conversion_summary: [],
    conversions: [],
  });
  await signIn(page);

  await page.goto('/?location=FR&device=mobile-ios&browser=safari');

  for (const endpoint of ['conversions', 'conversion_summary'])
    await expect
      .poll(
        () => {
          const query = api.requestsTo(endpoint).at(-1);
          return ['location', 'device', 'browser'].map(key => query?.get(key));
        },
        { timeout: 15_000 }
      )
      .toEqual(['FR', 'mobile-ios', 'safari']);
  await expect(page.getByText(/ignores device/)).toHaveCount(0);
});

test('a goal is compared with the previous period the viewer compares with', async ({
  page,
}) => {
  const api = await stubApi(page, {
    ...emptyOverview,
    conversion_summary: [
      {
        conversions: 70,
        sessions: 900,
        denominator: 900,
        conversion_rate_percent: 7.5,
        conversions_change: 10,
        conversions_growth_percent: 16.67,
        conversion_rate_change: 0.5,
      },
    ],
    conversions: [
      {
        channel: 'Paid',
        sessions: 100,
        denominator: 100,
        conversions: 9,
        conversion_rate_percent: 8.5,
        conversions_change: 2,
        conversions_growth_percent: 28.57,
        previous_sessions: 90,
        status: '',
      },
      {
        channel: 'Social',
        sessions: 0,
        denominator: 0,
        conversions: 0,
        conversion_rate_percent: 0,
        previous_sessions: 12,
        status: 'gone',
      },
    ],
  });
  await signIn(page);

  const panel = page.locator('section.panel', { hasText: 'Signed up' });
  await expect(panel.getByText('+16.67% (+10)').first()).toBeVisible();
  await expect(panel.getByText('+0.5 pp').first()).toBeVisible();
  await expect(panel.locator('tbody tr').nth(0)).toContainText('+28.57% (+2)');
  await expect(panel.locator('tbody tr').nth(1)).toContainText('Gone (was 12)');
  for (const endpoint of ['conversions', 'conversion_summary']) {
    const query = api.requestsTo(endpoint)[0];
    expect(query?.get('include_previous_period')).toBe('true');
    expect(query?.get('compare')).toBe('previous_period');
  }
});

test('a goal nobody reached says there is no data', async ({ page }) => {
  await stubApi(page, {
    ...emptyOverview,
    conversion_summary: [],
    conversions: [],
  });
  await signIn(page);

  const panel = page.locator('section.panel', { hasText: 'Signed up' });
  await expect(panel.getByText('No data')).toBeVisible();
  await expect(panel.getByText(/sessions converted/)).toHaveCount(0);
});

test('an event-conditions goal is titled by its conditions and asks the API with them', async ({
  page,
}) => {
  const expectedMatch = JSON.stringify([
    {
      op: 'starts_with',
      values: ['signup_', 'register_'],
      not: false,
      ignore_case: false,
    },
    { op: 'ends_with', values: ['_test'], not: true, ignore_case: false },
  ]);
  const api = await stubApi(page, {
    ...emptyOverview,
    conversion_summary: [
      {
        conversions: 3,
        sessions: 30,
        denominator: 30,
        conversion_rate_percent: 10,
      },
    ],
    conversions: [
      {
        channel: 'Direct',
        sessions: 30,
        denominator: 30,
        conversions: 3,
        conversion_rate_percent: 10,
      },
    ],
  });
  await signIn(page);

  const panel = page.locator('section.panel', { hasText: 'Real signups' });
  await expect(panel.getByRole('heading')).toHaveText(
    'Real signups · starts with signup_ or register_, and not ends with _test'
  );
  await expect(
    panel.getByText('3 of 30 sessions converted (10%)')
  ).toBeVisible();
  await expect
    .poll(() =>
      api
        .requestsTo('conversions')
        .some(query => query.get('goal_event_match') === expectedMatch)
    )
    .toBe(true);
  expect(
    api
      .requestsTo('conversions')
      .filter(query => query.has('goal_event_match'))
      .every(query => !query.has('goal_path') && !query.has('goal_event'))
  ).toBe(true);
});

test('a goal with a denominator sends it to the API and shows the rate the API returned', async ({
  page,
}) => {
  const api = await stubApi(page, {
    ...emptyOverview,
    conversion_summary: [
      {
        conversions: 5,
        sessions: 90,
        denominator: 20,
        conversion_rate_percent: 25,
      },
    ],
    conversions: [
      {
        channel: 'Paid',
        sessions: 90,
        denominator: 20,
        conversions: 5,
        conversion_rate_percent: 25,
      },
    ],
  });
  await signIn(page);

  const panel = page.locator('section.panel', {
    has: page.getByRole('heading', { name: /^Booked per visitor/ }),
  });
  await expect(
    panel.getByText('5 of 20 visitors converted (25%)')
  ).toBeVisible();
  expect(
    api
      .requestsTo('conversion_summary')
      .some(query => query.get('goal_denominator') === 'visitor')
  ).toBe(true);
});
