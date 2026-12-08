import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type Row = Record<string, number | string | null>;

describe.concurrent('a page in context', () => {
  const env = inject('tinybird');

  const visit = (
    scope: Scope,
    pages: readonly string[],
    visitor: { readonly visitorId?: string; readonly idMode?: string } = {}
  ) => {
    const sessionId = crypto.randomUUID();
    return pages.map((pathname, index) =>
      createPageHitEvent({
        ...scope,
        ...visitor,
        pathname,
        sessionId,
        offsetSeconds: index * 10,
      })
    );
  };

  const firstRow = async (
    pipe: string,
    scope: Scope,
    params: Readonly<Record<string, string>>,
    ready: (row: Row) => boolean
  ): Promise<Row | undefined> =>
    (
      await waitForRow(
        () =>
          pipeRows<Row>(env, pipe, {
            tenant_id: scope.tenantId,
            domain: scope.domain,
            ...params,
          }),
        rows => rows[0] !== undefined && ready(rows[0])
      )
    )[0];

  describe('visitor_counts', () => {
    it('counts the sessions and visitors that viewed the page, a trailing slash ignored', async () => {
      const scope = createScope();
      await ingestEvents(env, [
        ...visit(scope, ['/pricing', '/other'], {
          visitorId: 'known-1',
          idMode: 'persistent',
        }),
        ...visit(scope, ['/home', '/pricing/'], {
          visitorId: 'daily-1',
          idMode: 'daily_direct',
        }),
        ...visit(scope, ['/other'], {
          visitorId: 'known-2',
          idMode: 'persistent',
        }),
      ]);
      await firstRow(
        'visitor_counts',
        scope,
        {},
        row => Number(row.sessions) === 3
      );

      const row = await firstRow(
        'visitor_counts',
        scope,
        { page: '/pricing' },
        () => true
      );

      expect({
        sessions: Number(row?.sessions),
        known: Number(row?.known_visitors),
        anonymous: Number(row?.anonymous_visitors),
      }).toEqual({ sessions: 2, known: 1, anonymous: 1 });
    });
  });
});
