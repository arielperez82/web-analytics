import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

const CAP = 1000;
const BATCH = 400;

describe('row limits', () => {
  const env = inject('tinybird');

  const ingestInBatches = async (events: readonly unknown[]) => {
    for (let at = 0; at < events.length; at += BATCH)
      await ingestEvents(
        env,
        events.slice(at, at + BATCH) as Parameters<typeof ingestEvents>[1]
      );
  };

  it.each(['campaigns', 'top_pages', 'entry_pages'])(
    'never returns more than %s rows however many are asked for',
    async pipe => {
      const scope = createScope();
      await ingestInBatches(
        Array.from({ length: CAP + 1 }, (_, index) =>
          createPageHitEvent({
            ...scope,
            pathname: `/p${String(index)}`,
            utm: { utm_source: `s${String(index)}` },
          })
        )
      );
      const params = { tenant_id: scope.tenantId, domain: scope.domain };
      await waitForRow(
        () =>
          pipeRows<unknown>(env, pipe, {
            ...params,
            skip: String(CAP),
            limit: '5',
          }),
        rows => rows.length >= 1
      );

      const rows = await pipeRows<unknown>(env, pipe, {
        ...params,
        limit: '5000',
      });

      expect(rows).toHaveLength(CAP);
    },
    120_000
  );

  it('reads a search over 200 characters as its first 200', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/',
        utm: { utm_source: 'a'.repeat(250) },
      }),
    ]);
    const params = { tenant_id: scope.tenantId, domain: scope.domain };
    await waitForRow(
      () => pipeRows<unknown>(env, 'campaigns', params),
      rows => rows.length >= 1
    );

    const rows = await pipeRows<unknown>(env, 'campaigns', {
      ...params,
      search: 'a'.repeat(300),
    });

    expect(rows).toHaveLength(1);
  });
});
