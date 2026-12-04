import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
  createSiblingSite,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

const ALL_TIME = '1970-01-01';

type DayRow = { date: string };

type StepRow = { step: number | string; sessions: number | string };

const SIGNUP_FUNNEL = JSON.stringify([
  { path: '/pricing' },
  { path: '/signup' },
]);

describe.concurrent('a range that starts before any data', () => {
  const env = inject('tinybird');

  const visit = (scope: Scope, at: string, pathname = '/a') =>
    createPageHitEvent({ ...scope, pathname, now: new Date(at) });

  const signup = (scope: Scope, at: string) => {
    const sessionId = crypto.randomUUID();
    return [
      createPageHitEvent({
        ...scope,
        pathname: '/pricing',
        sessionId,
        now: new Date(at),
      }),
      createPageHitEvent({
        ...scope,
        pathname: '/signup',
        sessionId,
        offsetSeconds: 30,
        now: new Date(at),
      }),
    ];
  };

  const days = (
    pipe: string,
    scope: Scope,
    params: Readonly<Record<string, string>>
  ) =>
    waitForRow(
      () =>
        pipeRows<DayRow>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...params,
        }),
      rows => rows.length > 0 && rows.length < 400
    );

  const firstAndLast = (rows: readonly DayRow[]) => [
    rows[0]?.date,
    rows.at(-1)?.date,
  ];

  it.each(['daily_series', 'daily_engagement_series'])(
    '%s starts All Time at the first day with data',
    async pipe => {
      const scope = createScope();
      await ingestEvents(env, [visit(scope, '2026-11-09T12:00:00Z')]);

      const rows = await days(pipe, scope, {
        date_from: ALL_TIME,
        date_to: '2026-11-12',
      });

      expect(firstAndLast(rows)).toEqual(['2026-11-09', '2026-11-12']);
      expect(rows).toHaveLength(4);
    }
  );

  it('reads the first day with data in the time zone the days are read in', async () => {
    const scope = createScope();
    await ingestEvents(env, [visit(scope, '2026-11-09T23:31:00Z')]);

    const rows = await days('daily_series', scope, {
      date_from: ALL_TIME,
      date_to: '2026-11-12',
      tz: 'Europe/Madrid',
    });

    expect(firstAndLast(rows)).toEqual(['2026-11-10', '2026-11-12']);
  });

  it('starts at the first data of the domain asked for, not an older site of the same tenant', async () => {
    const scope = createScope();
    const olderSite = createSiblingSite(scope);
    await ingestEvents(env, [
      visit(olderSite, '2026-10-01T12:00:00Z'),
      visit(scope, '2026-11-09T12:00:00Z'),
    ]);

    const rows = await days('daily_series', scope, {
      date_from: ALL_TIME,
      date_to: '2026-11-12',
    });

    expect(firstAndLast(rows)).toEqual(['2026-11-09', '2026-11-12']);
  });

  it('keeps a range that starts after 2010 as sent, even before the first data, so a new site compares with the quiet period before it', async () => {
    const scope = createScope();
    await ingestEvents(env, [visit(scope, '2026-11-09T12:00:00Z')]);

    const rows = await days('daily_series', scope, {
      date_from: '2026-11-01',
      date_to: '2026-11-12',
    });

    expect(firstAndLast(rows)).toEqual(['2026-11-01', '2026-11-12']);
  });

  it('keeps the range as sent when the tenant has no data to start from', async () => {
    const scope = createScope();

    const rows = await pipeRows<DayRow>(env, 'daily_series', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      date_from: '2009-12-30',
      date_to: '2010-01-02',
    });

    expect(firstAndLast(rows)).toEqual(['2009-12-30', '2010-01-02']);
  });

  it('answers an All Time funnel for a site younger than a year instead of refusing it as too long', async () => {
    const scope = createScope();
    await ingestEvents(env, signup(scope, '2026-11-09T12:00:00Z'));

    const rows = await waitForRow(
      () =>
        pipeRows<StepRow>(env, 'funnel', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          steps: SIGNUP_FUNNEL,
          date_from: ALL_TIME,
          date_to: '2026-11-12',
        }),
      steps => steps.some(row => Number(row.sessions) > 0)
    );

    expect(rows.map(row => Number(row.sessions))).toEqual([1, 1]);
  });

  it('still refuses an All Time funnel whose data spans more than 366 days', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...signup(scope, '2025-01-01T12:00:00Z'),
      ...signup(scope, '2026-11-09T12:00:00Z'),
    ]);
    const allTime = () =>
      pipeRows<StepRow>(env, 'funnel', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        steps: SIGNUP_FUNNEL,
        date_from: ALL_TIME,
        date_to: '2026-11-12',
      });
    await waitForRow(
      () =>
        pipeRows<StepRow>(env, 'funnel', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          steps: SIGNUP_FUNNEL,
          date_from: '2026-11-01',
          date_to: '2026-11-12',
        }),
      steps => steps.some(row => Number(row.sessions) > 0)
    );

    await expect(allTime()).rejects.toThrow(/366 days/);
  });
});
