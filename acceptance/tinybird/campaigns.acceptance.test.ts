import { describe, expect, inject, it } from 'vitest';

import {
  createPageHitEvent,
  createRivalTenant,
  createScope,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import {
  pipeRows,
  waitForPipeRows,
} from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';

type CampaignRow = {
  utm: string;
  sessions: number | string;
  hits: number | string;
};

describe.concurrent('campaigns pipe', () => {
  const env = inject('tinybird');
  const campaigns = (
    scope: Scope,
    minRows: number,
    params: Record<string, string> = {}
  ) =>
    waitForPipeRows<CampaignRow>(
      env,
      'campaigns',
      { tenant_id: scope.tenantId, domain: scope.domain, ...params },
      minRows
    );
  const sessionsByLabel = (rows: readonly CampaignRow[]) =>
    Object.fromEntries(
      rows.map(({ utm, sessions }) => [utm, Number(sessions)])
    );
  const arrive = (
    scope: Scope,
    utm: Readonly<Record<string, string>>,
    extra = {}
  ) => createPageHitEvent({ ...scope, pathname: '/', utm, ...extra });

  it('groups sessions by source and medium unless told otherwise', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }),
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }),
      arrive(scope, { utm_source: 'newsletter', utm_medium: 'email' }),
    ]);

    const rows = await campaigns(scope, 2);

    expect(sessionsByLabel(rows)).toEqual({
      'google / cpc': 2,
      'newsletter / email': 1,
    });
  });

  it('shows what carries no UTM as a row of its own, named (none)', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {}),
      arrive(scope, { utm_source: 'google' }),
    ]);

    const rows = await campaigns(scope, 2);

    expect(sessionsByLabel(rows)).toEqual({
      '(none) / (none)': 1,
      'google / (none)': 1,
    });
  });

  it('reads capitals and lower case as the same campaign', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'Google', utm_medium: 'CPC' }),
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }),
    ]);

    const rows = await campaigns(scope, 1);

    expect(sessionsByLabel(rows)).toEqual({ 'google / cpc': 2 });
  });

  it('breaks sessions down by exactly the dimensions asked for, in the order source, medium, campaign, term, content', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'spring',
        utm_term: 'shoes',
        utm_content: 'hero',
      }),
      arrive(scope, {
        utm_source: 'bing',
        utm_medium: 'cpc',
        utm_campaign: 'spring',
        utm_term: 'shoes',
        utm_content: 'footer',
      }),
    ]);

    const byCampaign = await campaigns(scope, 1, { dimensions: 'campaign' });
    const everything = await campaigns(scope, 2, {
      dimensions: 'content,source,term,campaign,medium',
    });

    expect(sessionsByLabel(byCampaign)).toEqual({ spring: 2 });
    expect(sessionsByLabel(everything)).toEqual({
      'google / cpc / spring / shoes / hero': 1,
      'bing / cpc / spring / shoes / footer': 1,
    });
  });

  it('credits a session to the UTMs of its first page view and counts every page view as a hit', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'google', utm_medium: 'cpc' }, { sessionId }),
      arrive(
        scope,
        { utm_source: 'newsletter', utm_medium: 'email' },
        { sessionId, offsetSeconds: 30 }
      ),
    ]);

    const rows = await campaigns(scope, 1);

    expect(
      rows.map(row => [row.utm, Number(row.sessions), Number(row.hits)])
    ).toEqual([['google / cpc', 1, 2]]);
  });

  it('lists the busiest first and stops at the limit, with a page skipped on request', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...['a', 'a', 'a', 'b', 'b', 'c'].map(source =>
        arrive(scope, { utm_source: source, utm_medium: 'm' })
      ),
    ]);

    const capped = await campaigns(scope, 2, { limit: '2' });
    const next = await campaigns(scope, 1, { limit: '2', skip: '2' });

    expect(capped.map(row => row.utm)).toEqual(['a / m', 'b / m']);
    expect(next.map(row => row.utm)).toEqual(['c / m']);
  });

  it('keeps one tenant out of another tenant’s campaigns', async () => {
    const scope = createScope();
    const rival = createRivalTenant(scope);
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'mine', utm_medium: 'email' }),
      arrive(rival, { utm_source: 'theirs', utm_medium: 'email' }),
    ]);
    await campaigns(scope, 1);

    const rows = await pipeRows<CampaignRow>(env, 'campaigns', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
    });

    expect(sessionsByLabel(rows)).toEqual({ 'mine / email': 1 });
  });
});
