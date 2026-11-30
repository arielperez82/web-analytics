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
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

const DAY_MS = 86_400_000;
const daysFromNow = (days: number): Date =>
  new Date(Date.now() + days * DAY_MS);
const dayString = (days: number): string =>
  new Date(daysFromNow(days).getTime() - 60_000).toISOString().slice(0, 10);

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
    params: Record<string, string> = {},
    minSessions = minRows
  ) =>
    waitForRow(
      () =>
        pipeRows<CampaignRow>(env, 'campaigns', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...params,
        }),
      rows =>
        rows.length >= minRows &&
        rows.reduce((total, row) => total + Number(row.sessions), 0) >=
          minSessions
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

    const rows = await campaigns(scope, 1, {}, 2);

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

  it('shows (none) for every dimension that has no value', async () => {
    const scope = createScope();
    await ingestEvents(env, [arrive(scope, { utm_source: 'google' })]);

    const rows = await Promise.all(
      ['source', 'medium', 'campaign', 'term', 'content', 'campaign,term'].map(
        dimensions => campaigns(scope, 1, { dimensions })
      )
    );

    expect(rows.map(each => each.map(row => row.utm))).toEqual([
      ['google'],
      ['(none)'],
      ['(none)'],
      ['(none)'],
      ['(none)'],
      ['(none) / (none)'],
    ]);
  });

  it('lowercases every dimension', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {
        utm_source: 'Google',
        utm_medium: 'CPC',
        utm_campaign: 'Spring',
        utm_term: 'Shoes',
        utm_content: 'Hero',
      }),
    ]);

    const rows = await campaigns(scope, 1, {
      dimensions: 'source,medium,campaign,term,content',
    });

    expect(rows.map(row => row.utm)).toEqual([
      'google / cpc / spring / shoes / hero',
    ]);
  });

  it('credits a session to the first page view on every dimension', async () => {
    const scope = createScope();
    const sessionId = crypto.randomUUID();
    const touch = (name: string) => ({
      utm_source: `${name}-s`,
      utm_medium: `${name}-m`,
      utm_campaign: `${name}-c`,
      utm_term: `${name}-t`,
      utm_content: `${name}-x`,
    });
    await ingestEvents(env, [
      arrive(scope, touch('first'), { sessionId }),
      arrive(scope, touch('second'), { sessionId, offsetSeconds: 30 }),
    ]);

    const rows = await campaigns(scope, 1, {
      dimensions: 'source,medium,campaign,term,content',
    });

    expect(rows.map(row => [row.utm, Number(row.hits)])).toEqual([
      ['first-s / first-m / first-c / first-t / first-x', 2],
    ]);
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
    const theirs = await campaigns(rival, 1);

    const mine = await campaigns(scope, 1);

    expect(sessionsByLabel(mine)).toEqual({ 'mine / email': 1 });
    expect(sessionsByLabel(theirs)).toEqual({ 'theirs / email': 1 });
  });

  it('compares with the days it is given and marks new and gone campaigns', async () => {
    const scope = createScope();
    const spring = { utm_source: 'google', utm_medium: 'cpc' };
    const winter = { utm_source: 'bing', utm_medium: 'cpc' };
    await ingestEvents(env, [
      arrive(scope, spring),
      arrive(scope, spring),
      arrive(scope, { utm_source: 'nl', utm_medium: 'email' }),
      arrive(scope, spring, { now: daysFromNow(-3) }),
      arrive(scope, winter, { now: daysFromNow(-3) }),
      arrive(scope, winter, { now: daysFromNow(-3) }),
    ]);

    const rows = await waitForPipeRows<
      CampaignRow & {
        previous_sessions: number | string;
        sessions_change: number | string;
        status: string;
        bar_percent: number | string;
        previous_bar_percent: number | string;
      }
    >(
      env,
      'campaigns',
      {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        date_from: dayString(0),
        date_to: dayString(0),
        include_previous_period: 'true',
        compare_from: dayString(-3),
        compare_to: dayString(-3),
      },
      3
    );

    expect(
      rows.map(row => ({
        utm: row.utm,
        sessions: Number(row.sessions),
        previous: Number(row.previous_sessions),
        change: Number(row.sessions_change),
        status: row.status,
        bar: Number(row.bar_percent),
        previousBar: Number(row.previous_bar_percent),
      }))
    ).toEqual([
      {
        utm: 'google / cpc',
        sessions: 2,
        previous: 1,
        change: 1,
        status: '',
        bar: 100,
        previousBar: 50,
      },
      {
        utm: 'nl / email',
        sessions: 1,
        previous: 0,
        change: 1,
        status: 'new',
        bar: 50,
        previousBar: 0,
      },
      {
        utm: 'bing / cpc',
        sessions: 0,
        previous: 2,
        change: -2,
        status: 'gone',
        bar: 0,
        previousBar: 100,
      },
    ]);
  });

  it('keeps only the rows whose label contains the search, ignoring case', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'Spring-Sale',
      }),
      arrive(scope, {
        utm_source: 'google',
        utm_medium: 'cpc',
        utm_campaign: 'winter',
      }),
      arrive(scope, {
        utm_source: 'bing',
        utm_medium: 'cpc',
        utm_campaign: 'spring-sale',
      }),
    ]);
    await campaigns(scope, 3, { dimensions: 'source,campaign' });

    const rows = await campaigns(scope, 2, {
      dimensions: 'source,campaign',
      search: 'SPRING',
    });

    expect(sessionsByLabel(rows)).toEqual({
      'google / spring-sale': 1,
      'bing / spring-sale': 1,
    });
  });

  it('treats the search as plain text, not as a pattern', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(scope, { utm_source: 'a.b', utm_medium: 'm' }),
      arrive(scope, { utm_source: 'axb', utm_medium: 'm' }),
    ]);
    await campaigns(scope, 2);

    const rows = await campaigns(scope, 1, { search: 'a.b' });

    expect(sessionsByLabel(rows)).toEqual({ 'a.b / m': 1 });
  });

  it('keeps only sessions from the given location', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      arrive(
        scope,
        { utm_source: 'es-ad', utm_medium: 'cpc' },
        { location: 'ES' }
      ),
      arrive(
        scope,
        { utm_source: 'fr-ad', utm_medium: 'cpc' },
        { location: 'FR' }
      ),
    ]);
    await campaigns(scope, 2);

    const rows = await campaigns(scope, 1, { location: 'ES' });

    expect(sessionsByLabel(rows)).toEqual({ 'es-ad / cpc': 1 });
  });
});
