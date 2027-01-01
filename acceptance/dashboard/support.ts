import type { Page } from '@playwright/test';

export type ApiRow = Readonly<
  Record<string, number | string | readonly string[] | null>
>;
type Route =
  readonly ApiRow[] | ((query: URLSearchParams) => readonly ApiRow[]);

export type FakeApi = {
  readonly requestsTo: (endpoint: string) => readonly URLSearchParams[];
};

export const stubApi = async (
  page: Page,
  routes: Readonly<Record<string, Route>>
): Promise<FakeApi> => {
  const requests: { endpoint: string; query: URLSearchParams }[] = [];
  await page.route('**/api/series*', async route => {
    const url = new URL(route.request().url());
    requests.push({ endpoint: 'series', query: url.searchParams });
    const found = routes.series;
    const rows =
      typeof found === 'function' ? found(url.searchParams) : (found ?? []);
    await route.fulfill({
      json: {
        grain: url.searchParams.get('grain') ?? 'day',
        series: Object.fromEntries(
          [
            'sessions',
            'known',
            'anonymous',
            'pageviews',
            'bounce_rate',
            'avg_session',
            ...(url.searchParams.has('page')
              ? ['exit_rate', 'entry_rate', 'landing_share']
              : []),
          ].map(metric => [metric, rows])
        ),
      },
    });
  });
  await page.route('**/api/endpoints/*', async route => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.split('/').pop() ?? '';
    requests.push({ endpoint, query: url.searchParams });
    const found = routes[endpoint];
    if (found === undefined) {
      await route.fulfill({
        status: 404,
        json: { error: `no fake for ${endpoint}` },
      });
      return;
    }
    await route.fulfill({
      json: {
        data: typeof found === 'function' ? found(url.searchParams) : found,
      },
    });
  });
  return {
    requestsTo: endpoint =>
      requests.filter(r => r.endpoint === endpoint).map(r => r.query),
  };
};

export const waitForHydration = async (page: Page): Promise<void> => {
  await page.waitForURL(url => url.searchParams.has('tz'), {
    timeout: 30_000,
  });
};

export const submitSignIn = async (page: Page): Promise<void> => {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByPlaceholder('dev login email').fill('acceptance@example.com');
  await page.getByRole('button', { name: 'Dev login' }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'), {
    timeout: 30_000,
  });
};

export const signIn = async (page: Page): Promise<void> => {
  await submitSignIn(page);
  await waitForHydration(page);
};

export const pickFilter = async (
  page: Page,
  title: string,
  value: string
): Promise<void> => {
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.getByRole('combobox', { name: title, exact: true }).fill(value);
  await page.getByRole('option', { name: value, exact: true }).click();
};

type PlacedCard = {
  readonly label: string;
  readonly x: number;
  readonly y: number;
};

/** The key figure cards as the viewer sees them: rows top to bottom, each row's labels left to right, with where each starts. */
export const keyFigureRows = async (
  page: Page
): Promise<readonly (readonly PlacedCard[])[]> => {
  const cards = await page
    .getByRole('group', { name: 'Key figures' })
    .locator('.kpi')
    .all();
  const placed = await Promise.all(
    cards.map(async card => {
      const box = await card.boundingBox();
      if (box === null) throw new Error('a key figure is not laid out');
      return {
        label: (await card.locator('.kpi-label').textContent()) ?? '',
        x: Math.round(box.x),
        y: Math.round(box.y),
      };
    })
  );
  const tops = [...new Set(placed.map(card => card.y))].sort((a, b) => a - b);
  return tops.map(top =>
    placed.filter(card => card.y === top).sort((a, b) => a.x - b.x)
  );
};

export const labelsOf = (
  rows: readonly (readonly PlacedCard[])[]
): readonly (readonly string[])[] =>
  rows.map(row => row.map(card => card.label));
