import { expect, test } from '@playwright/test';

import { type ApiRow, signIn, stubApi } from './support';

const score = (
  form_factor: string,
  value: number | null,
  band: string | null,
  extra: ApiRow = {}
): ApiRow => ({
  form_factor,
  score: value,
  band,
  previous_score: null,
  score_change: null,
  weight_covered: 100,
  missing_metrics: [],
  measurements: 120,
  ...extra,
});

const metric = (
  form_factor: string,
  metric_name: string,
  p75: number,
  extra: ApiRow = {}
): ApiRow => ({
  form_factor,
  metric_name,
  weight: 25,
  units: 'ms',
  measurements: 80,
  p75,
  score: 80,
  band: 'needs_improvement',
  good_percent: 60,
  needs_improvement_percent: 30,
  poor_percent: 10,
  previous_p75: null,
  p75_change: null,
  p75_change_percent: null,
  previous_score: null,
  score_change: null,
  ...extra,
});

const series = [
  {
    label: '2026-11-01',
    score: 70,
    band: 'needs_improvement',
    weight_covered: 100,
    missing_metrics: [],
    measurements: 10,
  },
  {
    label: '2026-11-02',
    score: 74,
    band: 'needs_improvement',
    weight_covered: 100,
    missing_metrics: [],
    measurements: 12,
  },
];

const listed = (query: URLSearchParams): readonly ApiRow[] => [
  {
    label: `slow ${query.get('dimension') ?? ''}`,
    score: 33,
    band: 'poor',
    weight_covered: 100,
    missing_metrics: [],
    measurements: 42,
  },
];

const speedRoutes = {
  web_vitals_score: [
    score('all', 72, 'needs_improvement'),
    score('mobile', 41, 'poor'),
    score('desktop', 91, 'good'),
  ],
  web_vitals_score_metrics: [
    metric('all', 'LCP', 2100.5),
    metric('mobile', 'LCP', 3200),
    metric('desktop', 'LCP', 1900),
  ],
  web_vitals_score_series: series,
  web_vitals_score_breakdown: listed,
};

const SCORE_ENDPOINTS = Object.keys(speedRoutes);

test('speed insights follow the dates of the chosen range', async ({
  page,
}) => {
  const api = await stubApi(page, speedRoutes);
  await signIn(page);

  await page.goto('/speed?from=2026-11-01&to=2026-11-03');

  await expect(page.getByText('2,100.5')).toBeVisible();
  for (const endpoint of SCORE_ENDPOINTS) {
    await expect
      .poll(() => api.requestsTo(endpoint).at(-1)?.get('date_from'))
      .toBe('2026-11-01');
    const query = api.requestsTo(endpoint).at(-1);
    expect(query?.get('date_to')).toBe('2026-11-03');
    expect(query?.has('days')).toBe(false);
  }
});

test('the Speed page shows the score by device and over time, each vital, mobile beside desktop and the lists worst first', async ({
  page,
}) => {
  await stubApi(page, speedRoutes);
  await signIn(page);

  await page.goto('/speed?from=2026-11-01&to=2026-11-03');

  const main = page.getByRole('main');
  const titles = [
    'Real experience score',
    'Real experience score per day',
    'Core Web Vitals',
    'Mobile and desktop',
    'Routes, worst first',
    'Pages, worst first',
    'Devices, worst first',
    'Browsers, worst first',
    'Countries, worst first',
  ];
  for (const title of titles)
    await expect(
      main.getByRole('heading', { level: 2, name: title, exact: true })
    ).toBeVisible();
  await expect(
    main.getByRole('group', { name: 'Real experience score chart' })
  ).toBeVisible();
  await expect(main.getByText('Weight 25%')).toBeVisible();
  await expect(
    main.getByRole('img', { name: 'Good 60%, needs improvement 30%, poor 10%' })
  ).toBeVisible();
  await expect(main.getByText('slow country')).toBeVisible();
});

test('at most two Speed panels sit side by side', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await stubApi(page, speedRoutes);
  await signIn(page);
  await page.goto('/speed?from=2026-11-01&to=2026-11-03');
  await expect(page.getByText('slow country')).toBeVisible();

  const panels = await page.getByRole('main').locator('section.panel').all();
  const tops = await Promise.all(
    panels.map(async panel => Math.round((await panel.boundingBox())?.y ?? -1))
  );

  const perRow = Object.values(
    tops.reduce<Record<number, number>>(
      (rows, top) => ({ ...rows, [top]: (rows[top] ?? 0) + 1 }),
      {}
    )
  );
  expect(Math.max(...perRow)).toBeLessThanOrEqual(2);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 700 }, hasTouch: true });

  test('the Speed page does not scroll sideways and keeps a 16px gutter', async ({
    page,
  }) => {
    await stubApi(page, speedRoutes);
    await signIn(page);
    await page.goto('/speed?from=2026-11-01&to=2026-11-03');
    await expect(page.getByText('slow country')).toBeVisible();

    const overflow = await page.evaluate<number>(
      'document.documentElement.scrollWidth - document.documentElement.clientWidth'
    );
    const gutter =
      (
        await page
          .getByRole('main')
          .locator('section.panel')
          .first()
          .boundingBox()
      )?.x ?? 0;

    expect(overflow).toBeLessThanOrEqual(0);
    expect(gutter).toBeGreaterThanOrEqual(16);
  });
});

test('speed insights are compared with the period before, until the viewer switches that off', async ({
  page,
}) => {
  const comparing = (query: URLSearchParams) =>
    query.get('include_previous_period') === 'true';
  const api = await stubApi(page, {
    ...speedRoutes,
    web_vitals_score: query =>
      comparing(query)
        ? [
            score('all', 72, 'needs_improvement', {
              previous_score: 68,
              score_change: 4,
            }),
          ]
        : [score('all', 72, 'needs_improvement')],
    web_vitals_score_metrics: query =>
      comparing(query)
        ? [
            metric('all', 'LCP', 2100.5, {
              previous_p75: 2300.5,
              p75_change: -200,
              p75_change_percent: -8.69,
            }),
          ]
        : [metric('all', 'LCP', 2100.5)],
  });
  await signIn(page);

  await page.goto('/speed?from=2026-11-08&to=2026-11-14');

  const main = page.getByRole('main');
  await expect(main.getByText('-8.69% (-200)')).toBeVisible();
  await expect(main.getByText('was 2,300.5 ms')).toBeVisible();
  await expect(main.getByText('+4', { exact: true })).toBeVisible();
  for (const endpoint of ['web_vitals_score', 'web_vitals_score_metrics']) {
    await expect
      .poll(() =>
        api
          .requestsTo(endpoint)
          .some(
            query =>
              comparing(query) &&
              query.get('compare') === 'previous_period' &&
              !query.has('compare_from') &&
              !query.has('compare_to')
          )
      )
      .toBe(true);
  }

  await page
    .getByRole('banner')
    .getByRole('group', { name: 'Compare to' })
    .getByRole('button', { name: 'None' })
    .click();

  await expect(page).toHaveURL(/compare=off/);
  await expect(main.getByText('2,100.5')).toBeVisible();
  await expect(main.getByText('-8.69% (-200)')).toHaveCount(0);
  for (const endpoint of ['web_vitals_score', 'web_vitals_score_metrics']) {
    await expect
      .poll(() => api.requestsTo(endpoint).at(-1)?.has('compare'))
      .toBe(false);
    await expect
      .poll(() =>
        api.requestsTo(endpoint).at(-1)?.has('include_previous_period')
      )
      .toBe(false);
  }
});
