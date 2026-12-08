import { describe, expect, inject, it } from 'vitest';

import {
  type AnalyticsEventRow,
  createCustomEvent,
  createPageHitEvent,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type PathRow = {
  steps: readonly string[];
  sessions: number | string;
  share_percent: number | null;
  bar_percent: number;
  conversions: number | string;
};

type Touch =
  | { readonly event: string; readonly payload?: Record<string, unknown> }
  | { readonly page: string };

type Goal = Readonly<Record<string, string>>;

const THANKS: Goal = { goal_path: '/thanks' };

describe.concurrent('conversion paths', () => {
  const env = inject('tinybird');

  const session = (
    scope: Scope,
    touches: readonly Touch[]
  ): readonly AnalyticsEventRow[] => {
    const sessionId = crypto.randomUUID();
    const start = Date.now();
    return touches.map((touch, index) => {
      const offsetSeconds = index * 30;
      if ('page' in touch)
        return createPageHitEvent({
          ...scope,
          pathname: touch.page,
          sessionId,
          offsetSeconds,
          now: new Date(start),
        });
      return createCustomEvent({
        ...scope,
        action: touch.event,
        payload: touch.payload ?? {},
        sessionId,
        now: new Date(start + offsetSeconds * 1000),
      });
    });
  };

  const pages = (...paths: readonly string[]): readonly Touch[] =>
    paths.map(page => ({ page }));

  const pathsTo = (
    scope: Scope,
    goal: Goal,
    isReady: (rows: readonly PathRow[]) => boolean,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<PathRow>(env, 'conversion_paths', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...goal,
          ...params,
        }),
      isReady
    );

  const atLeast = (count: number) => (rows: readonly PathRow[]) =>
    rows.length >= count;

  const summary = (rows: readonly PathRow[]) =>
    rows.map(row => [row.steps, Number(row.sessions)]);

  it('lists the pages that led to the goal page, most converting sessions first', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/home', '/pricing', '/thanks')),
      ...session(scope, pages('/home', '/pricing', '/thanks')),
      ...session(scope, pages('/blog', '/thanks')),
      ...session(scope, pages('/home', '/pricing')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(2));

    expect(summary(rows)).toEqual([
      [['(entry)', '/home', '/pricing'], 2],
      [['(entry)', '/blog'], 1],
    ]);
  });

  it('keeps the last three pages by default, and no (entry) when the session began further back', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/b', '/c', '/d', '/thanks')),
      ...session(scope, pages('/b', '/c', '/d', '/thanks')),
    ]);

    const rows = await pathsTo(scope, THANKS, atLeast(2));

    expect(summary(rows)).toEqual([
      [['(entry)', '/b', '/c', '/d'], 1],
      [['/b', '/c', '/d'], 1],
    ]);
  });

  it('follows as many pages back as the depth asked for', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...session(scope, pages('/a', '/b', '/c', '/d', '/e', '/f', '/thanks')),
    ]);

    const deepest = await pathsTo(scope, THANKS, atLeast(1), {
      depth: '5',
    });
    const shallowest = await pathsTo(scope, THANKS, atLeast(1), {
      depth: '1',
    });

    expect(summary(deepest)).toEqual([[['/b', '/c', '/d', '/e', '/f'], 1]]);
    expect(summary(shallowest)).toEqual([[['/f'], 1]]);
  });

  it.each(['0', '6', '-1'])('refuses a depth of %s', async depth => {
    const scope = createScope();

    await expect(
      pipeRows<PathRow>(env, 'conversion_paths', {
        tenant_id: scope.tenantId,
        ...THANKS,
        depth,
      })
    ).rejects.toThrow(/failed with 400.*depth must be 1 to 5/s);
  });
});
