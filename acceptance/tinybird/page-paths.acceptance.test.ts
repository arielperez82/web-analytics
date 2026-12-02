import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createRivalTenant,
  createScope,
  createSiblingSite,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import {
  ingestEvents,
  queryPipe,
} from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type StepRow = {
  pathname: string;
  sessions: number | string;
  status?: string;
  previous_sessions?: number | string;
  sessions_change?: number | string;
  share_percent?: number | string | null;
  previous_share_percent?: number | string | null;
  share_change?: number | string | null;
};

const DAY_MS = 86_400_000;
const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * DAY_MS);
const dayOf = (days: number): string =>
  new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);

describe.concurrent('next and previous pages', () => {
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
  const stepsOf = (
    pipe: 'next_pages' | 'previous_pages',
    scope: Scope,
    page: string,
    minRows: number,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<StepRow>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          pathname: page,
          ...params,
        }),
      rows => rows.length >= minRows
    );
  const summary = (rows: readonly StepRow[]) =>
    rows.map(row => [row.pathname, Number(row.sessions)]);
  const rowFor = (rows: readonly StepRow[], pathname: string) =>
    rows.find(row => row.pathname === pathname);

  describe('next pages', () => {
    it('lists where sessions went after the page, most first, with (exit) for sessions that ended there', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/x', '/a', '/b']),
        ...session(scope, ['/a', '/c']),
        ...session(scope, ['/a']),
      ]);

      const rows = await stepsOf('next_pages', scope, '/a', 3);

      expect(summary(rows)).toEqual([
        ['/b', 3],
        ['(exit)', 1],
        ['/c', 1],
      ]);
    });

    it('gives each step as a share of the sessions that viewed the page', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/a', '/c']),
        ...session(scope, ['/a']),
      ]);

      const rows = await stepsOf('next_pages', scope, '/a', 3);

      expect(Number(rowFor(rows, '/b')?.share_percent)).toBe(60);
      expect(Number(rowFor(rows, '/c')?.share_percent)).toBe(20);
      expect(Number(rowFor(rows, '(exit)')?.share_percent)).toBe(20);
    });

    it('takes the share over sessions that viewed the page, not over all sessions or all steps', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/x', '/y']),
        ...session(scope, ['/a', '/b', '/a', '/c']),
      ]);

      const rows = await stepsOf('next_pages', scope, '/a', 2);

      expect(Number(rowFor(rows, '/b')?.share_percent)).toBe(100);
      expect(Number(rowFor(rows, '/c')?.share_percent)).toBeCloseTo(33.33, 2);
    });

    it('follows the order the pages were viewed in, not the order they arrived in', async () => {
      const scope = createScope();
      const sessionId = crypto.randomUUID();
      const view = (pathname: string, offsetSeconds: number) =>
        createPageHitEvent({ ...scope, pathname, sessionId, offsetSeconds });
      await ingestEvents(env, [view('/b', 30), view('/c', 60), view('/a', 0)]);

      const next = await stepsOf('next_pages', scope, '/a', 1);
      const previous = await stepsOf('previous_pages', scope, '/c', 1);

      expect(summary(next)).toEqual([['/b', 1]]);
      expect(summary(previous)).toEqual([['/b', 1]]);
    });

    it('treats the home page as a page of its own', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/', '/b']),
        ...session(scope, ['/c', '/']),
        ...session(scope, ['/x', '/y']),
      ]);

      const next = await stepsOf('next_pages', scope, '/', 1);
      const previous = await stepsOf('previous_pages', scope, '/', 1);

      expect(summary(next)).toEqual([
        ['(exit)', 1],
        ['/b', 1],
      ]);
      expect(summary(previous)).toEqual([
        ['(entry)', 1],
        ['/c', 1],
      ]);
    });

    it('ignores a reload of the page and counts each next page once per session', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/a', '/b']),
        ...session(scope, ['/a', '/b', '/a', '/b', '/a', '/c']),
      ]);

      const rows = await stepsOf('next_pages', scope, '/a', 2);

      expect(summary(rows)).toEqual([
        ['/b', 2],
        ['/c', 1],
      ]);
    });

    it('treats a trailing slash as the same page, in the choice and in the journey', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a/', '/b/']),
        ...session(scope, ['/a', '/b']),
      ]);

      const rows = await stepsOf('next_pages', scope, '/a/', 1);

      expect(summary(rows)).toEqual([['/b', 2]]);
    });

    it('refuses a request that names no page', async () => {
      const scope = createScope();

      await expect(
        queryPipe(env, 'next_pages', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
        })
      ).rejects.toThrow(/failed with 400.*pathname/);
    });

    it('compares with the period before: new and gone steps, shares and their change in points', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/a', '/b']),
        ...session(scope, ['/a', '/new']),
        ...session(scope, ['/a', '/b'], yesterday),
        ...session(scope, ['/a', '/old'], yesterday),
        ...session(scope, ['/x', '/y']),
        ...session(scope, ['/x', '/y'], yesterday),
      ]);

      const rows = await stepsOf('next_pages', scope, '/a', 3, {
        date_from: dayOf(0),
        date_to: dayOf(0),
        include_previous_period: 'true',
        compare_from: dayOf(-1),
        compare_to: dayOf(-1),
      });

      const b = rowFor(rows, '/b');
      expect(Number(b?.sessions)).toBe(2);
      expect(Number(b?.previous_sessions)).toBe(1);
      expect(Number(b?.share_percent)).toBeCloseTo(66.67, 2);
      expect(Number(b?.previous_share_percent)).toBe(50);
      expect(Number(b?.share_change)).toBeCloseTo(16.67, 2);
      const fresh = rowFor(rows, '/new');
      expect(fresh?.status).toBe('new');
      expect(fresh?.previous_share_percent).toBeNull();
      const gone = rowFor(rows, '/old');
      expect(gone?.status).toBe('gone');
      expect(gone?.share_percent).toBeNull();
      expect(gone?.share_change).toBeNull();
    });
  });

  describe('previous pages', () => {
    it('lists where sessions came from before the page, with (entry) for sessions that began there', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/b', '/a']),
        ...session(scope, ['/b', '/a', '/z']),
        ...session(scope, ['/c', '/a']),
        ...session(scope, ['/a', '/z']),
      ]);

      const rows = await stepsOf('previous_pages', scope, '/a', 3);

      expect(summary(rows)).toEqual([
        ['/b', 2],
        ['(entry)', 1],
        ['/c', 1],
      ]);
      expect(Number(rowFor(rows, '/b')?.share_percent)).toBe(50);
    });

    it('takes the share over sessions that viewed the page, not over all sessions or all steps', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/b', '/a']),
        ...session(scope, ['/b', '/a']),
        ...session(scope, ['/x', '/y']),
        ...session(scope, ['/c', '/a', '/b', '/a']),
      ]);

      const rows = await stepsOf('previous_pages', scope, '/a', 2);

      expect(Number(rowFor(rows, '/b')?.share_percent)).toBe(100);
      expect(Number(rowFor(rows, '/c')?.share_percent)).toBeCloseTo(33.33, 2);
    });

    it('counts each previous page once per session however often the page was viewed', async () => {
      const scope = createScope();
      await ingestEvents(env, [...session(scope, ['/b', '/a', '/b', '/a'])]);

      const rows = await stepsOf('previous_pages', scope, '/a', 1);

      expect(summary(rows)).toEqual([['/b', 1]]);
    });
  });

  it.each(['next_pages', 'previous_pages'] as const)(
    '%s never follows the sessions of another tenant on the same domain, or of a sibling site',
    async pipe => {
      const mine = createScope();
      const rival = createRivalTenant(mine);
      const sibling = createSiblingSite(mine);
      const journey = (scope: Scope) =>
        ['/before', '/a', '/after'].map((pathname, index) =>
          createPageHitEvent({
            ...scope,
            pathname,
            sessionId: scope.tenantId + scope.domain,
            offsetSeconds: index * 30,
          })
        );
      const secret = (scope: Scope) =>
        ['/secret-before', '/a', '/secret-after'].map((pathname, index) =>
          createPageHitEvent({
            ...scope,
            pathname,
            sessionId: crypto.randomUUID(),
            offsetSeconds: index * 30,
          })
        );
      await ingestEvents(env, [
        ...journey(mine),
        ...secret(rival),
        ...secret(sibling),
      ]);

      const rows = await stepsOf(pipe, mine, '/a', 1, {});

      expect(rows.map(row => row.pathname)).toEqual([
        pipe === 'next_pages' ? '/after' : '/before',
      ]);
    }
  );
});
