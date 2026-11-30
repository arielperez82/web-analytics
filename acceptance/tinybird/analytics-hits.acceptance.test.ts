import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createScope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type HitRow = { readonly pathname: string };
type UtmRow = Readonly<
  Record<
    'utm_campaign' | 'utm_content' | 'utm_medium' | 'utm_source' | 'utm_term',
    string
  >
>;

describe.concurrent('page_hits like_filter', () => {
  const env = inject('tinybird');

  it('narrows the hits to those whose payload contains the search term', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      createPageHitEvent({ ...scope, pathname: '/pricing' }),
      createPageHitEvent({
        ...scope,
        pathname: '/blog',
        utm: { utm_source: 'newsletter' },
      }),
    ]);

    const rows = await waitForRow(
      () =>
        pipeRows<HitRow>(env, 'page_hits', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          like_filter: 'utm_source',
        }),
      r => r.length >= 1
    );

    expect(rows.map(row => row.pathname)).toEqual(['/blog']);
  });

  it('matches the term regardless of case', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      createPageHitEvent({ ...scope, pathname: '/Pricing' }),
      createPageHitEvent({ ...scope, pathname: '/blog' }),
    ]);

    const rows = await waitForRow(
      () =>
        pipeRows<HitRow>(env, 'page_hits', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          like_filter: 'PRICING',
        }),
      r => r.length >= 1
    );

    expect(rows.map(row => row.pathname)).toEqual(['/Pricing']);
  });

  it('carries every UTM parameter of the hit', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      createPageHitEvent({
        ...scope,
        pathname: '/landing',
        utm: {
          utm_source: 'google',
          utm_medium: 'cpc',
          utm_campaign: 'spring-sale',
          utm_term: 'running shoes',
          utm_content: 'hero-banner',
        },
      }),
    ]);

    const rows = await waitForRow(
      () =>
        pipeRows<UtmRow>(env, 'page_hits', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
        }),
      r => r.length >= 1
    );

    expect(rows).toMatchObject([
      {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'spring-sale',
        utm_term: 'running shoes',
        utm_content: 'hero-banner',
      },
    ]);
  });
});
