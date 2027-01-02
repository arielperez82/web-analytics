import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Row = Record<string, number | string | readonly string[] | null>;

const DAY_MS = 86_400_000;
const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * DAY_MS);
const dayOf = (days: number): string =>
  new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);

const IPHONE = 'Mozilla/5.0 (iPhone) Safari';
const DESKTOP = 'Mozilla/5.0 (Macintosh) Chrome/120';

const today = { date_from: dayOf(0), date_to: dayOf(0) };
const compared = { ...today, compare: 'previous_period' };

describe.concurrent('where a page’s sessions landed', () => {
  const env = inject('tinybird');

  const visit = (
    scope: Scope,
    pages: readonly string[],
    {
      phone = false,
      now,
    }: { readonly phone?: boolean; readonly now?: Date } = {}
  ) => {
    const sessionId = crypto.randomUUID();
    return pages.map((pathname, index) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        userAgent: phone ? IPHONE : DESKTOP,
        offsetSeconds: index * 10,
        now,
      })
    );
  };

  /**
   * Today eight sessions, six of them on an iPhone: two landed on /p, two more viewed it later, four never did. On a
   * phone one landed on /p, two more viewed it, three never did. Yesterday five sessions: one landed on /p, two more
   * viewed it, two never did. No session crosses midnight.
   */
  const seedLandings = (scope: Scope) => {
    const yesterday = daysFromNow(-1);
    return ingestEvents(env, [
      ...visit(scope, ['/p'], { phone: true }),
      ...visit(scope, ['/p', '/q']),
      ...visit(scope, ['/x', '/p'], { phone: true }),
      ...visit(scope, ['/x', '/p', '/y'], { phone: true }),
      ...visit(scope, ['/home'], { phone: true }),
      ...visit(scope, ['/home', '/z'], { phone: true }),
      ...visit(scope, ['/q'], { phone: true }),
      ...visit(scope, ['/z']),
      ...visit(scope, ['/p'], { now: yesterday }),
      ...visit(scope, ['/x', '/p'], { now: yesterday }),
      ...visit(scope, ['/x', '/p'], { now: yesterday }),
      ...visit(scope, ['/home'], { now: yesterday }),
      ...visit(scope, ['/home'], { now: yesterday }),
    ]);
  };

  const rows = (
    pipe: string,
    scope: Scope,
    params: Readonly<Record<string, string>>,
    ready: (found: readonly Row[]) => boolean = found => found.length > 0
  ) =>
    waitForRow(
      () =>
        pipeRows<Row>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...params,
        }),
      ready
    );

  const seeded = async (scope: Scope) => {
    await seedLandings(scope);
    await rows(
      'visitor_counts',
      scope,
      compared,
      ([row]) =>
        Number(row?.sessions) === 8 && Number(row?.previous_sessions) === 5
    );
  };

  const engagement = async (
    scope: Scope,
    params: Readonly<Record<string, string>> = {}
  ) => (await rows('engagement', scope, { ...compared, ...params }))[0];

  const pair = (row: Row | undefined, figure: string) => [
    Number(row?.[`${figure}_percent`]),
    Number(row?.[`previous_${figure}_percent`]),
  ];

  const percent = (part: number, whole: number) =>
    Math.round((part * 10_000) / whole) / 100;

  const entryRowOfP = async (
    scope: Scope,
    params: Readonly<Record<string, string>> = {}
  ) =>
    (
      await rows(
        'entry_pages',
        scope,
        { ...compared, include_previous_period: 'true', ...params },
        found => found.some(row => row.pathname === '/p')
      )
    ).find(row => row.pathname === '/p');

  const sessionsOf = async (
    scope: Scope,
    params: Readonly<Record<string, string>> = {}
  ): Promise<readonly [number, number]> => {
    const [row] = await rows('visitor_counts', scope, {
      ...compared,
      ...params,
    });
    return [Number(row?.sessions), Number(row?.previous_sessions)];
  };

  describe('entry rate', () => {
    it('is the share of the sessions that viewed the page that started on it, in both periods, with its change in points', async () => {
      const scope = createScope();
      await seeded(scope);

      const row = await engagement(scope, { page: '/p' });

      expect(pair(row, 'entry_rate')).toEqual([50, 33.33]);
      expect(Number(row?.entry_rate_change)).toBeCloseTo(16.67, 2);
      expect(Number(row?.entry_rate_growth_percent)).toBeCloseTo(50.02, 2);
    });

    it('counts as landings the sessions entry_pages lists for the page, over the sessions visitor_counts counts for it', async () => {
      const scope = createScope();
      await seeded(scope);
      const entry = await entryRowOfP(scope);
      const [viewed, previousViewed] = await sessionsOf(scope, { page: '/p' });

      const row = await engagement(scope, { page: '/p' });

      expect(pair(row, 'entry_rate')).toEqual([
        percent(Number(entry?.sessions), viewed),
        percent(Number(entry?.previous_sessions), previousViewed),
      ]);
    });

    it('is the share of the path that is only (entry) on the page’s paths_to_page', async () => {
      const scope = createScope();
      await seeded(scope);
      const paths = await rows(
        'paths_to_page',
        scope,
        { ...compared, pathname: '/p', include_previous_period: 'true' },
        found => found.length >= 2
      );
      const landed = paths.find(
        path => JSON.stringify(path.steps) === JSON.stringify(['(entry)'])
      );

      const row = await engagement(scope, { page: '/p' });

      expect(pair(row, 'entry_rate')).toEqual(pair(landed, 'share'));
    });

    it('narrows with another filter, as the page’s other figures do', async () => {
      const scope = createScope();
      await seeded(scope);

      const row = await engagement(scope, {
        page: '/p',
        device: 'mobile-ios',
      });

      expect(Number(row?.entry_rate_percent)).toBeCloseTo(33.33, 2);
    });

    it('is empty without a page, and for a page no session viewed', async () => {
      const scope = createScope();
      await seeded(scope);

      const overall = await engagement(scope);
      const unseen = await engagement(scope, { page: '/never' });

      expect(overall?.entry_rate_percent).toBeNull();
      expect(overall?.entry_rate_change).toBeNull();
      expect(unseen?.entry_rate_percent).toBeNull();
    });
  });

  describe('landing share', () => {
    it('is the share of all sessions that started on the page, in both periods, with its change in points', async () => {
      const scope = createScope();
      await seeded(scope);

      const row = await engagement(scope, { page: '/p' });

      expect(pair(row, 'landing_share')).toEqual([25, 20]);
      expect(Number(row?.landing_share_change)).toBe(5);
      expect(Number(row?.landing_share_growth_percent)).toBe(25);
    });

    it('counts the sessions entry_pages lists for the page over the sessions visitor_counts counts without the page', async () => {
      const scope = createScope();
      await seeded(scope);
      const entry = await entryRowOfP(scope);
      const [all, previousAll] = await sessionsOf(scope);

      const row = await engagement(scope, { page: '/p' });

      expect(pair(row, 'landing_share')).toEqual([
        percent(Number(entry?.sessions), all),
        percent(Number(entry?.previous_sessions), previousAll),
      ]);
    });

    it('keeps the other filters in its denominator, never the page', async () => {
      const scope = createScope();
      await seeded(scope);
      const phone = { device: 'mobile-ios' };
      const entry = await entryRowOfP(scope, phone);
      const [all] = await sessionsOf(scope, phone);

      const row = await engagement(scope, { page: '/p', ...phone });

      expect(all).toBe(6);
      expect(Number(row?.landing_share_percent)).toBe(
        percent(Number(entry?.sessions), all)
      );
    });

    it('is empty without a page, and nought for a page no session started on', async () => {
      const scope = createScope();
      await seeded(scope);

      const overall = await engagement(scope);
      const inner = await engagement(scope, { page: '/y' });

      expect(overall?.landing_share_percent).toBeNull();
      expect(overall?.landing_share_change).toBeNull();
      expect(Number(inner?.landing_share_percent)).toBe(0);
    });
  });

  describe('entry_pages', () => {
    const landingShares = (found: readonly Row[]) =>
      Object.fromEntries(
        found.map(row => [
          String(row.pathname),
          [
            Number(row.landing_share_percent),
            Number(row.previous_landing_share_percent),
          ],
        ])
      );

    const entryRows = (
      scope: Scope,
      params: Readonly<Record<string, string>> = {}
    ) =>
      rows(
        'entry_pages',
        scope,
        { ...compared, include_previous_period: 'true', ...params },
        found => found.length >= 5
      );

    it('gives each page’s share of all sessions, its sessions over visitor_counts sessions, in both periods', async () => {
      const scope = createScope();
      await seeded(scope);
      const [all, previousAll] = await sessionsOf(scope);

      const found = await entryRows(scope);

      expect(landingShares(found)).toEqual(
        Object.fromEntries(
          found.map(row => [
            String(row.pathname),
            [
              percent(Number(row.sessions), all),
              percent(Number(row.previous_sessions), previousAll),
            ],
          ])
        )
      );
      expect(landingShares(found)).toEqual({
        '/p': [25, 20],
        '/x': [25, 40],
        '/home': [25, 40],
        '/q': [12.5, 0],
        '/z': [12.5, 0],
      });
      expect(
        Number(found.find(row => row.pathname === '/x')?.landing_share_change)
      ).toBe(-15);
    });

    it('gives the page’s row the landing share engagement gives the page', async () => {
      const scope = createScope();
      await seeded(scope);
      const entry = await entryRowOfP(scope);

      const row = await engagement(scope, { page: '/p' });

      expect(pair(entry, 'landing_share')).toEqual(pair(row, 'landing_share'));
    });

    it('keeps each share over all sessions in scope when it lists one page at a time, and narrows with another filter', async () => {
      const scope = createScope();
      await seeded(scope);
      await entryRows(scope);

      const [first] = await rows('entry_pages', scope, {
        ...today,
        limit: '1',
      });
      const phone = await rows(
        'entry_pages',
        scope,
        { ...today, device: 'mobile-ios' },
        found => found.length >= 4
      );

      expect(Number(first?.landing_share_percent)).toBe(25);
      expect(
        Object.fromEntries(
          phone.map(row => [
            String(row.pathname),
            Number(row.landing_share_percent),
          ])
        )
      ).toEqual({
        '/p': percent(1, 6),
        '/x': percent(2, 6),
        '/home': percent(2, 6),
        '/q': percent(1, 6),
      });
    });
  });

  describe('the engagement series', () => {
    const FIGURES = ['entry_rate', 'landing_share'] as const;

    const figuresOf = (row: Row | undefined) =>
      FIGURES.flatMap(figure => pair(row, figure));

    it.each([
      ['daily_engagement_series', {}],
      ['hourly_engagement_series', { bucket_hours: '24' }],
    ] as const)(
      '%s gives the page’s entry rate and landing share for its day, as engagement does over that day',
      async (pipe, grain) => {
        const scope = createScope();
        await seeded(scope);
        const whole = await engagement(scope, { page: '/p' });

        const [row] = await rows(pipe, scope, {
          ...compared,
          ...grain,
          page: '/p',
        });

        expect(figuresOf(row)).toEqual([50, 33.33, 25, 20]);
        expect(figuresOf(row)).toEqual(figuresOf(whole));
      }
    );

    it.each(['daily_engagement_series', 'hourly_engagement_series'])(
      '%s has neither without a page',
      async pipe => {
        const scope = createScope();
        await seeded(scope);

        const [row] = await rows(pipe, scope, today);

        expect(row?.entry_rate_percent).toBeNull();
        expect(row?.landing_share_percent).toBeNull();
      }
    );
  });
});
