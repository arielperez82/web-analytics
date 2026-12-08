import { describe, expect, inject, it } from 'vitest';

import {
  type AnalyticsEventRow,
  createPageHitEvent,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type PathRow = { pathname: string; sessions: number | string };

describe.concurrent('funnel step suggestions', () => {
  const env = inject('tinybird');

  const visit = (
    scope: Scope,
    pathname: string,
    extra: { readonly sessionId?: string } = {}
  ): AnalyticsEventRow => createPageHitEvent({ ...scope, pathname, ...extra });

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
});
