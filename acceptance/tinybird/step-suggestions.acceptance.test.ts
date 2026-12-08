import { describe, expect, inject, it } from 'vitest';

import {
  type AnalyticsEventRow,
  createPageHitEvent,
  createRivalTenant,
  createScope,
  createSiblingSite,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type PathRow = { pathname: string; sessions: number | string };

const DAY_MS = 86_400_000;
const BOT_UA =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

describe.concurrent('funnel step suggestions', () => {
  const env = inject('tinybird');

  const visit = (
    scope: Scope,
    pathname: string,
    extra: {
      readonly sessionId?: string;
      readonly userAgent?: string;
      readonly daysAgo?: number;
    } = {}
  ): AnalyticsEventRow => {
    const { daysAgo = 0, ...rest } = extra;
    return createPageHitEvent({
      ...scope,
      pathname,
      ...rest,
      now: new Date(Date.now() - daysAgo * DAY_MS),
    });
  };

  const pathsOf = (
    scope: Scope,
    isReady: (rows: readonly PathRow[]) => boolean,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<PathRow>(env, 'seen_page_paths', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...params,
        }),
      isReady
    );

  const summary = (rows: readonly PathRow[]) =>
    rows.map(row => [row.pathname, Number(row.sessions)]);

  it('suggests the pages a site was seen on, most sessions first, each written as a funnel step matches it', async () => {
    const scope = createScope();
    const returning = crypto.randomUUID();
    await ingestEvents(env, [
      visit(scope, '/pricing/'),
      visit(scope, '/pricing'),
      visit(scope, '/pricing', { sessionId: returning }),
      visit(scope, '/pricing', { sessionId: returning }),
      visit(scope, '/caf%C3%A9'),
      visit(scope, '/café'),
      visit(scope, '/'),
    ]);

    const rows = await pathsOf(scope, r => r.length >= 3);

    expect(summary(rows)).toEqual([
      ['/pricing', 3],
      ['/café', 2],
      ['/', 1],
    ]);
  });

  it('leaves out pages seen only by bots, only more than 90 days ago, or only on another site or tenant', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      visit(scope, '/lately', { daysAgo: 89 }),
      visit(scope, '/long-ago', { daysAgo: 91 }),
      visit(scope, '/crawled', { userAgent: BOT_UA }),
      visit(createSiblingSite(scope), '/sibling'),
      visit(createRivalTenant(scope), '/rival'),
      visit(scope, '/today'),
    ]);

    const rows = await pathsOf(scope, r => r.length >= 2);

    expect(rows.map(row => row.pathname)).toEqual(['/lately', '/today']);
  });

  it("suggests from every site of the tenant when no site is chosen, never from another tenant's", async () => {
    const scope = createScope();
    await ingestEvents(env, [
      visit(scope, '/home'),
      visit(createSiblingSite(scope), '/sibling'),
      visit(createRivalTenant(scope), '/rival'),
    ]);

    const rows = await waitForRow(
      () =>
        pipeRows<PathRow>(env, 'seen_page_paths', {
          tenant_id: scope.tenantId,
        }),
      r => r.length >= 2
    );

    expect(rows.map(row => row.pathname)).toEqual(['/home', '/sibling']);
  });
});
