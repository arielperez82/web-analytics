import { describe, expect, inject, it } from 'vitest';

import {
  createCustomEvent,
  createPageHitEvent,
  createScope,
  createWebVitalEvent,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type EdgeRow = {
  pathname: string;
  sessions: number | string;
  status?: string;
  previous_sessions?: number | string;
  sessions_change?: number | string;
  sessions_growth_percentage?: number | string;
  bar_percent: number | string;
  previous_bar_percent?: number | string;
  bounce_rate_percent?: number | string | null;
  previous_bounce_rate_percent?: number | string | null;
  bounce_rate_change?: number | string | null;
  exit_rate_percent?: number | string | null;
  previous_exit_rate_percent?: number | string | null;
  exit_rate_change?: number | string | null;
};

const DAY_MS = 86_400_000;
const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * DAY_MS);
const dayOf = (days: number): string =>
  new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);

describe.concurrent('entry and exit page rates', () => {
  const env = inject('tinybird');

  const session = (scope: Scope, pages: readonly string[], now?: Date) => {
    const sessionId = crypto.randomUUID();
    return pages.map((pathname, index) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        offsetSeconds: index * 30,
        now,
      })
    );
  };
  const engagedSession = (scope: Scope, page: string) => {
    const sessionId = crypto.randomUUID();
    return [
      createPageHitEvent({ ...scope, pathname: page, sessionId }),
      createCustomEvent({ ...scope, action: 'signup_click', sessionId }),
    ];
  };
  const rowsOf = (
    pipe: string,
    scope: Scope,
    minRows: number,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<EdgeRow>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...params,
        }),
      rows => rows.length >= minRows
    );
  const rowFor = (rows: readonly EdgeRow[], pathname: string) =>
    rows.find(row => row.pathname === pathname);

  describe('entry pages bounce rate', () => {
    it('is the share of sessions that viewed only the entry page', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a']),
        ...session(scope, ['/a', '/next']),
        ...session(scope, ['/a', '/next']),
        ...session(scope, ['/a']),
        ...session(scope, ['/b', '/next']),
      ]);

      const rows = await rowsOf('entry_pages', scope, 2);

      expect(Number(rowFor(rows, '/a')?.bounce_rate_percent)).toBe(50);
      expect(Number(rowFor(rows, '/b')?.bounce_rate_percent)).toBe(0);
    });

    it('does not count a one-page session that did something else as a bounce', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a']),
        ...engagedSession(scope, '/a'),
      ]);

      const rows = await rowsOf('entry_pages', scope, 1);

      expect(Number(rowFor(rows, '/a')?.bounce_rate_percent)).toBe(50);
    });

    it('adds up to the bounce rate that engagement reports', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a']),
        ...session(scope, ['/a', '/x']),
        ...session(scope, ['/b']),
        ...session(scope, ['/c']),
        ...engagedSession(scope, '/c'),
      ]);

      const rows = await rowsOf('entry_pages', scope, 3);
      const [overall] = await waitForRow(
        () =>
          pipeRows<{ bounce_rate_percent: number | string }>(
            env,
            'engagement',
            {
              tenant_id: scope.tenantId,
              domain: scope.domain,
            }
          ),
        found => found.length >= 1 && Number(found[0]?.bounce_rate_percent) > 0
      );

      const sessions = rows.reduce((sum, row) => sum + Number(row.sessions), 0);
      const bounced = rows.reduce(
        (sum, row) =>
          sum + (Number(row.sessions) * Number(row.bounce_rate_percent)) / 100,
        0
      );
      expect(Math.round((bounced * 10_000) / sessions) / 100).toBe(
        Number(overall?.bounce_rate_percent)
      );
    });

    it('compares sessions and bounce rate with the period before, with no figures for a page that was absent', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/a']),
        ...session(scope, ['/a', '/next']),
        ...session(scope, ['/new']),
        ...session(scope, ['/a'], yesterday),
        ...session(scope, ['/a'], yesterday),
        ...session(scope, ['/a'], yesterday),
        ...session(scope, ['/a', '/next'], yesterday),
        ...session(scope, ['/old'], yesterday),
      ]);
      const day = dayOf(0);
      const dayBefore = dayOf(-1);

      const rows = await waitForRow(
        () =>
          pipeRows<EdgeRow>(env, 'entry_pages', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: day,
            date_to: day,
            include_previous_period: 'true',
            compare_from: dayBefore,
            compare_to: dayBefore,
          }),
        found => found.length >= 3
      );

      const a = rowFor(rows, '/a');
      expect(Number(a?.sessions)).toBe(2);
      expect(Number(a?.previous_sessions)).toBe(4);
      expect(Number(a?.bounce_rate_percent)).toBe(50);
      expect(Number(a?.previous_bounce_rate_percent)).toBe(75);
      expect(Number(a?.bounce_rate_change)).toBe(-25);
      const fresh = rowFor(rows, '/new');
      expect(fresh?.status).toBe('new');
      expect(fresh?.previous_bounce_rate_percent).toBeNull();
      expect(fresh?.bounce_rate_change).toBeNull();
      const gone = rowFor(rows, '/old');
      expect(gone?.status).toBe('gone');
      expect(Number(gone?.sessions)).toBe(0);
      expect(gone?.bounce_rate_percent).toBeNull();
      expect(gone?.bounce_rate_change).toBeNull();
    });

    it('sizes both periods bars on one scale', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/a']),
        ...session(scope, ['/a'], yesterday),
        ...session(scope, ['/a'], yesterday),
        ...session(scope, ['/a'], yesterday),
        ...session(scope, ['/a'], yesterday),
      ]);
      const day = dayOf(0);
      const dayBefore = dayOf(-1);

      const [row] = await waitForRow(
        () =>
          pipeRows<EdgeRow>(env, 'entry_pages', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: day,
            date_to: day,
            include_previous_period: 'true',
            compare_from: dayBefore,
            compare_to: dayBefore,
          }),
        found => found.length >= 1
      );

      expect(Number(row?.bar_percent)).toBe(25);
      expect(Number(row?.previous_bar_percent)).toBe(100);
    });
  });

  describe('exit pages exit rate', () => {
    it('is the share of sessions that viewed the page and left from it', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/x']),
        ...session(scope, ['/x', '/y']),
        ...session(scope, ['/z', '/x', '/y']),
        ...session(scope, ['/y', '/x']),
      ]);

      const rows = await rowsOf('exit_pages', scope, 2);

      expect(Number(rowFor(rows, '/x')?.sessions)).toBe(2);
      expect(Number(rowFor(rows, '/x')?.exit_rate_percent)).toBe(50);
      expect(Number(rowFor(rows, '/y')?.sessions)).toBe(2);
      expect(Number(rowFor(rows, '/y')?.exit_rate_percent)).toBeCloseTo(
        66.67,
        2
      );
    });

    it('counts a session once however often it viewed the page, and never passes 100 percent', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/x', '/x', '/x']),
        ...session(scope, ['/x', '/y', '/x']),
      ]);

      const rows = await rowsOf('exit_pages', scope, 1);

      expect(Number(rowFor(rows, '/x')?.sessions)).toBe(2);
      expect(Number(rowFor(rows, '/x')?.exit_rate_percent)).toBe(100);
    });

    it('compares exits and exit rate with the period before, with no figures for a page that was absent', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/x']),
        ...session(scope, ['/x', '/y']),
        ...session(scope, ['/new']),
        ...session(scope, ['/x'], yesterday),
        ...session(scope, ['/x'], yesterday),
        ...session(scope, ['/old'], yesterday),
      ]);
      const day = dayOf(0);
      const dayBefore = dayOf(-1);

      const rows = await waitForRow(
        () =>
          pipeRows<EdgeRow>(env, 'exit_pages', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: day,
            date_to: day,
            include_previous_period: 'true',
            compare_from: dayBefore,
            compare_to: dayBefore,
          }),
        found => found.length >= 4
      );

      const x = rowFor(rows, '/x');
      expect(Number(x?.sessions)).toBe(1);
      expect(Number(x?.previous_sessions)).toBe(2);
      expect(Number(x?.exit_rate_percent)).toBe(50);
      expect(Number(x?.previous_exit_rate_percent)).toBe(100);
      expect(Number(x?.exit_rate_change)).toBe(-50);
      const fresh = rowFor(rows, '/new');
      expect(fresh?.status).toBe('new');
      expect(fresh?.previous_exit_rate_percent).toBeNull();
      const gone = rowFor(rows, '/old');
      expect(gone?.status).toBe('gone');
      expect(gone?.exit_rate_percent).toBeNull();
      expect(gone?.exit_rate_change).toBeNull();
    });
  });

  const compared = (pipe: string, scope: Scope, minRows: number) =>
    waitForRow(
      () =>
        pipeRows<EdgeRow>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          date_from: dayOf(0),
          date_to: dayOf(0),
          include_previous_period: 'true',
          compare_from: dayOf(-1),
          compare_to: dayOf(-1),
        }),
      rows => rows.length >= minRows
    );

  describe('review gaps', () => {
    it('reports a page with no bounces as 0, not as missing', async () => {
      const scope = createScope();
      await ingestEvents(env, [...session(scope, ['/a', '/next'])]);

      const rows = await rowsOf('entry_pages', scope, 1);

      expect(rowFor(rows, '/a')?.bounce_rate_percent).not.toBeNull();
      expect(Number(rowFor(rows, '/a')?.bounce_rate_percent)).toBe(0);
    });

    it('does not let an automatic web vital turn a one-page session into an engaged one', async () => {
      const scope = createScope();
      const sessionId = crypto.randomUUID();
      await ingestEvents(env, [
        createPageHitEvent({ ...scope, pathname: '/a', sessionId }),
        createWebVitalEvent({
          ...scope,
          name: 'LCP',
          value: 1200,
          pathname: '/a',
          sessionId,
        }),
      ]);

      const rows = await rowsOf('entry_pages', scope, 1);

      expect(Number(rowFor(rows, '/a')?.bounce_rate_percent)).toBe(100);
    });

    it('does not count two views of the same page as a bounce', async () => {
      const scope = createScope();
      await ingestEvents(env, [...session(scope, ['/a', '/a'])]);

      const rows = await rowsOf('entry_pages', scope, 1);

      expect(Number(rowFor(rows, '/a')?.bounce_rate_percent)).toBe(0);
    });

    it('sizes bars on the busiest row of either period, whichever row holds it', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...Array.from({ length: 4 }, () => session(scope, ['/now'])).flat(),
        ...session(scope, ['/then']),
        ...Array.from({ length: 8 }, () =>
          session(scope, ['/then'], yesterday)
        ).flat(),
      ]);

      const rows = await compared('entry_pages', scope, 2);

      const bars = (path: string) => [
        Number(rowFor(rows, path)?.bar_percent),
        Number(rowFor(rows, path)?.previous_bar_percent),
      ];
      expect(bars('/now')).toEqual([50, 0]);
      expect(bars('/then')).toEqual([12.5, 100]);
    });

    it('gives a new or gone entry page the figures of the one period it has', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/new']),
        ...session(scope, ['/old'], yesterday),
      ]);

      const rows = await compared('entry_pages', scope, 2);

      expect(Number(rowFor(rows, '/new')?.bounce_rate_percent)).toBe(100);
      expect(Number(rowFor(rows, '/new')?.previous_sessions)).toBe(0);
      expect(Number(rowFor(rows, '/old')?.previous_bounce_rate_percent)).toBe(
        100
      );
      expect(Number(rowFor(rows, '/old')?.sessions_change)).toBe(-1);
    });

    it('places a session in the period of its first page view, for entry and for exit', async () => {
      const scope = createScope();
      const sessionId = crypto.randomUUID();
      await ingestEvents(env, [
        createPageHitEvent({
          ...scope,
          pathname: '/started-yesterday',
          sessionId,
          now: daysFromNow(-1),
        }),
        createPageHitEvent({
          ...scope,
          pathname: '/ended-today',
          sessionId,
        }),
      ]);

      const entries = await compared('entry_pages', scope, 1);
      const exits = await compared('exit_pages', scope, 1);

      expect(Number(rowFor(entries, '/started-yesterday')?.sessions)).toBe(0);
      expect(
        Number(rowFor(entries, '/started-yesterday')?.previous_sessions)
      ).toBe(1);
      expect(Number(rowFor(exits, '/ended-today')?.sessions)).toBe(0);
      expect(Number(rowFor(exits, '/ended-today')?.previous_sessions)).toBe(1);
    });

    it('gives a page that was viewed but no longer exited from a rate of 0, still listed, not as gone', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/v', '/z']),
        ...session(scope, ['/v'], yesterday),
      ]);

      const rows = await compared('exit_pages', scope, 2);

      const viewed = rowFor(rows, '/v');
      expect(viewed?.status).toBe('');
      expect(Number(viewed?.sessions)).toBe(0);
      expect(Number(viewed?.exit_rate_percent)).toBe(0);
      expect(Number(viewed?.previous_exit_rate_percent)).toBe(100);
      expect(Number(viewed?.exit_rate_change)).toBe(-100);
    });

    it('counts a session that began before the range as part of the earlier period, with or without a comparison', async () => {
      const scope = createScope();
      const sessionId = crypto.randomUUID();
      await ingestEvents(env, [
        createPageHitEvent({
          ...scope,
          pathname: '/early',
          sessionId,
          now: daysFromNow(-1),
        }),
        createPageHitEvent({ ...scope, pathname: '/a', sessionId }),
        ...session(scope, ['/other', '/next']),
      ]);

      const rows = await waitForRow(
        () =>
          pipeRows<EdgeRow>(env, 'entry_pages', {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            date_from: dayOf(0),
            date_to: dayOf(0),
          }),
        found => found.length >= 1
      );

      expect(rows.map(row => row.pathname)).toEqual(['/other']);
    });

    it('does not call an exit page new or gone because it was only viewed, not exited from, in one period', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...Array.from({ length: 5 }, () =>
          session(scope, ['/pricing', '/z'], yesterday)
        ).flat(),
        ...Array.from({ length: 3 }, () => session(scope, ['/pricing'])).flat(),
      ]);

      const rows = await compared('exit_pages', scope, 1);

      const pricing = rowFor(rows, '/pricing');
      expect(pricing?.status).toBe('');
      expect(Number(pricing?.sessions)).toBe(3);
      expect(Number(pricing?.previous_sessions)).toBe(0);
      expect(Number(pricing?.previous_exit_rate_percent)).toBe(0);
    });

    it('reports a fall in sessions as a negative percentage', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/a']),
        ...session(scope, ['/a'], yesterday),
        ...session(scope, ['/a'], yesterday),
      ]);

      const rows = await compared('entry_pages', scope, 1);

      expect(Number(rowFor(rows, '/a')?.sessions_change)).toBe(-1);
      expect(Number(rowFor(rows, '/a')?.sessions_growth_percentage)).toBe(-50);
    });
  });
});
