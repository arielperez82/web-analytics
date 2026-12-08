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

type PathRow = {
  steps: readonly string[];
  sessions: number | string;
  bar_percent: number | string;
  status?: string;
  previous_sessions?: number | string;
  share_percent?: number | string | null;
  previous_share_percent?: number | string | null;
  share_change?: number | string | null;
};

type Pipe = 'paths_from_page' | 'paths_to_page';

const CRAWLER = 'Mozilla/5.0 (Linux; Android 10) Googlebot/2.1';
const DAY_MS = 86_400_000;
const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * DAY_MS);
const dayOf = (days: number): string =>
  new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);

describe.concurrent('paths to and from a page', () => {
  const env = inject('tinybird');

  const session = (
    scope: Scope,
    pages: readonly string[],
    {
      now,
      userAgent,
      location,
    }: { now?: Date; userAgent?: string; location?: string } = {}
  ) => {
    const sessionId = crypto.randomUUID();
    return pages.map((pathname, index) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        userAgent,
        location,
        offsetSeconds: index * 30,
        now,
      })
    );
  };
  const pathsOf = (
    pipe: Pipe,
    scope: Scope,
    page: string,
    minRows: number,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<PathRow>(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          pathname: page,
          ...params,
        }),
      rows => rows.length >= minRows
    );
  const summary = (rows: readonly PathRow[]) =>
    rows.map(row => [row.steps, Number(row.sessions)]);
  const rowFor = (rows: readonly PathRow[], steps: readonly string[]) =>
    rows.find(row => row.steps.join('>') === steps.join('>'));

  describe('paths to the page', () => {
    it('lists the pages sessions took before they first reached the page, most first, led by (entry) when the path goes back to the start', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/b', '/x']),
        ...session(scope, ['/a', '/b', '/x', '/y']),
        ...session(scope, ['/c', '/x']),
        ...session(scope, ['/x', '/y']),
        ...session(scope, ['/y', '/z']),
      ]);

      const rows = await pathsOf('paths_to_page', scope, '/x', 3);

      expect(summary(rows)).toEqual([
        [['(entry)', '/a', '/b'], 2],
        [['(entry)'], 1],
        [['(entry)', '/c'], 1],
      ]);
      expect(Number(rowFor(rows, ['(entry)', '/a', '/b'])?.share_percent)).toBe(
        50
      );
      expect(Number(rowFor(rows, ['(entry)'])?.share_percent)).toBe(25);
      expect(Number(rows[0]?.bar_percent)).toBe(100);
    });

    it('follows as many pages back as the depth asks for, collapsing reloads, and leaves out (entry) when the start lies further back', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/b', '/c', '/d', '/x']),
        ...session(scope, ['/d', '/d', '/x']),
      ]);

      const deep = await pathsOf('paths_to_page', scope, '/x', 2, {
        depth: '2',
      });

      expect(summary(deep)).toEqual([
        [['(entry)', '/d'], 1],
        [['/c', '/d'], 1],
      ]);
    });

    it('stops at the first view of the page', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/x', '/b', '/x', '/c']),
      ]);

      const rows = await pathsOf('paths_to_page', scope, '/x', 1);

      expect(summary(rows)).toEqual([[['(entry)', '/a'], 1]]);
    });

    it('compares with the period before: new and gone paths, shares and their change in points', async () => {
      const scope = createScope();
      const yesterday = daysFromNow(-1);
      await ingestEvents(env, [
        ...session(scope, ['/a', '/x']),
        ...session(scope, ['/a', '/x']),
        ...session(scope, ['/new', '/x']),
        ...session(scope, ['/a', '/x'], { now: yesterday }),
        ...session(scope, ['/old', '/x'], { now: yesterday }),
      ]);

      const rows = await pathsOf('paths_to_page', scope, '/x', 3, {
        date_from: dayOf(0),
        date_to: dayOf(0),
        include_previous_period: 'true',
        compare_from: dayOf(-1),
        compare_to: dayOf(-1),
      });

      const kept = rowFor(rows, ['(entry)', '/a']);
      expect(Number(kept?.sessions)).toBe(2);
      expect(Number(kept?.previous_sessions)).toBe(1);
      expect(Number(kept?.share_percent)).toBeCloseTo(66.67, 2);
      expect(Number(kept?.previous_share_percent)).toBe(50);
      expect(Number(kept?.share_change)).toBeCloseTo(16.67, 2);
      expect(rowFor(rows, ['(entry)', '/new'])?.status).toBe('new');
      const gone = rowFor(rows, ['(entry)', '/old']);
      expect(gone?.status).toBe('gone');
      expect(gone?.share_percent).toBeNull();
    });
  });

  describe('paths from the page', () => {
    it('lists the pages sessions went on to after they last left the page, most first, ending with (exit) when the session ends within the depth', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/x', '/a', '/b']),
        ...session(scope, ['/y', '/x', '/a', '/b']),
        ...session(scope, ['/x']),
        ...session(scope, ['/x', '/c', '/d', '/e', '/f']),
        ...session(scope, ['/y', '/z']),
      ]);

      const rows = await pathsOf('paths_from_page', scope, '/x', 3);

      expect(summary(rows)).toEqual([
        [['/a', '/b', '(exit)'], 2],
        [['(exit)'], 1],
        [['/c', '/d', '/e'], 1],
      ]);
      expect(Number(rowFor(rows, ['/a', '/b', '(exit)'])?.share_percent)).toBe(
        50
      );
    });

    it('starts after the last view of the page, so a path never runs back through it', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/x', '/b', '/x', '/c']),
      ]);

      const rows = await pathsOf('paths_from_page', scope, '/x', 1);

      expect(summary(rows)).toEqual([[['/c', '(exit)'], 1]]);
    });

    it('follows as many pages on as the depth asks for', async () => {
      const scope = createScope();
      await ingestEvents(env, [...session(scope, ['/x', '/a', '/b', '/c'])]);

      const rows = await pathsOf('paths_from_page', scope, '/x', 1, {
        depth: '1',
      });

      expect(summary(rows)).toEqual([[['/a'], 1]]);
    });
  });

  it.each(['paths_to_page', 'paths_from_page'] as const)(
    '%s matches the page as the Pages list writes it: a trailing slash is ignored, and a percent-encoded spelling is a page of its own',
    async pipe => {
      const scope = createScope();
      const around = (page: string, other: string) =>
        pipe === 'paths_to_page' ? [other, page] : [page, other];
      const pathOf = (other: string) =>
        pipe === 'paths_to_page' ? ['(entry)', other] : [other, '(exit)'];
      await ingestEvents(env, [
        ...session(scope, around('/x/', '/a/')),
        ...session(scope, around('/x', '/a')),
        ...session(scope, around('/caf%C3%A9', '/b')),
        ...session(scope, around('/café', '/c')),
      ]);

      const slashed = await pathsOf(pipe, scope, '/x/', 1);
      const accented = await pathsOf(pipe, scope, '/café', 1);

      expect(summary(slashed)).toEqual([[pathOf('/a'), 2]]);
      expect(summary(accented)).toEqual([[pathOf('/c'), 1]]);
    }
  );

  it.each(['paths_to_page', 'paths_from_page'] as const)(
    '%s keeps only the sessions the filters keep, as the page figures do',
    async pipe => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/fr', '/x', '/fr'], { location: 'FR' }),
        ...session(scope, ['/es', '/x', '/es'], { location: 'ES' }),
      ]);

      const rows = await pathsOf(pipe, scope, '/x', 1, { location: 'FR' });

      expect(summary(rows)).toEqual([
        [pipe === 'paths_to_page' ? ['(entry)', '/fr'] : ['/fr', '(exit)'], 1],
      ]);
    }
  );

  it.each(['paths_to_page', 'paths_from_page'] as const)(
    '%s leaves bots out',
    async pipe => {
      const scope = createScope();
      await ingestEvents(env, [
        ...session(scope, ['/a', '/x', '/a']),
        ...session(scope, ['/bot', '/x', '/bot'], { userAgent: CRAWLER }),
      ]);

      const rows = await pathsOf(pipe, scope, '/x', 1);

      expect(rows.flatMap(row => row.steps)).not.toContain('/bot');
    }
  );

  it.each(['paths_to_page', 'paths_from_page'] as const)(
    '%s never follows the sessions of another tenant on the same domain, or of a sibling site',
    async pipe => {
      const mine = createScope();
      const rival = createRivalTenant(mine);
      const sibling = createSiblingSite(mine);
      const journey = (scope: Scope, pages: readonly string[]) =>
        pages.map((pathname, index) =>
          createPageHitEvent({
            ...scope,
            pathname,
            sessionId: scope.tenantId + scope.domain,
            offsetSeconds: index * 30,
          })
        );
      await ingestEvents(env, [
        ...journey(mine, ['/before', '/x', '/after']),
        ...journey(rival, ['/secret-before', '/x', '/secret-after']),
        ...journey(sibling, ['/secret-before', '/x', '/secret-after']),
      ]);

      const rows = await pathsOf(pipe, mine, '/x', 1);

      expect(summary(rows)).toEqual([
        [
          pipe === 'paths_to_page'
            ? ['(entry)', '/before']
            : ['/after', '(exit)'],
          1,
        ],
      ]);
    }
  );

  it.each(['paths_to_page', 'paths_from_page'] as const)(
    '%s refuses a request that names no page',
    async pipe => {
      const scope = createScope();

      await expect(
        queryPipe(env, pipe, {
          tenant_id: scope.tenantId,
          domain: scope.domain,
        })
      ).rejects.toThrow(/failed with 400.*pathname/);
    }
  );

  it.each([
    ['paths_to_page', '0'],
    ['paths_from_page', '6'],
  ] as const)('%s refuses a depth of %s', async (pipe, depth) => {
    const scope = createScope();

    await expect(
      queryPipe(env, pipe, {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        pathname: '/x',
        depth,
      })
    ).rejects.toThrow(/failed with 400.*depth must be 1 to 5/s);
  });
});
