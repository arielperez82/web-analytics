import { describe, expect, inject, it } from 'vitest';

import {
  type AnalyticsEventRow,
  createCustomEvent,
  createPageHitEvent,
  createRivalTenant,
  createScope,
  createSiblingSite,
  createWebVitalEvent,
  type Scope,
} from '../../testing/tinybird/helpers/factories';
import { pipeRows } from '../../testing/tinybird/helpers/pipe-rows';
import { ingestEvents } from '../../testing/tinybird/helpers/tinybird-client';
import { waitForRow } from '../../testing/tinybird/helpers/wait-for-row';

type PathRow = { pathname: string; sessions: number | string };
type EventRow = { event: string; sessions: number | string };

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

  const happened = (
    scope: Scope,
    action: string,
    extra: {
      readonly sessionId?: string;
      readonly userAgent?: string;
      readonly daysAgo?: number;
    } = {}
  ): AnalyticsEventRow =>
    createCustomEvent({
      ...scope,
      action,
      ...(extra.sessionId === undefined ? {} : { sessionId: extra.sessionId }),
      ...(extra.userAgent === undefined
        ? {}
        : { payload: { user_agent: extra.userAgent } }),
      now: new Date(Date.now() - (extra.daysAgo ?? 0) * DAY_MS),
    });

  const eventsOf = (
    scope: Scope,
    isReady: (rows: readonly EventRow[]) => boolean,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<EventRow>(env, 'seen_event_names', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...params,
        }),
      isReady
    );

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

  it('narrows the pages to those containing what was typed, ignoring case', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      visit(scope, '/Pricing/Team'),
      visit(scope, '/blog/pricing-news'),
      visit(scope, '/blog/pricing-news'),
      visit(scope, '/about'),
    ]);
    await pathsOf(scope, r => r.length >= 3);

    const rows = await pathsOf(scope, r => r.length >= 2, {
      search: 'PRICING',
    });

    expect(rows.map(row => row.pathname)).toEqual([
      '/blog/pricing-news',
      '/Pricing/Team',
    ]);
  });

  it('suggests 10 pages unless asked for more, and never more than 50', async () => {
    const scope = createScope();
    await ingestEvents(
      env,
      Array.from({ length: 55 }, (_, index) =>
        visit(scope, `/page-${String(index).padStart(2, '0')}`)
      )
    );
    await pathsOf(scope, r => r.length >= 10);

    const asked = (limit?: number) =>
      pipeRows<PathRow>(env, 'seen_page_paths', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        ...(limit === undefined ? {} : { limit }),
      });

    expect((await asked()).map(row => row.pathname)).toEqual(
      Array.from({ length: 10 }, (_, index) => `/page-0${String(index)}`)
    );
    expect(await asked(3)).toHaveLength(3);
    expect(await asked(1000)).toHaveLength(50);
  });

  it('suggests only pages a funnel step can name: from /, up to 200 characters, without % ? or #', async () => {
    const scope = createScope();
    const longest = `/${'a'.repeat(199)}`;
    await ingestEvents(env, [
      visit(scope, longest),
      visit(scope, `${longest}b`),
      visit(scope, '/100%25'),
      visit(scope, '/what%3F'),
      visit(scope, '/tag%23one'),
      visit(scope, 'relative'),
      visit(scope, '/ok'),
    ]);

    const rows = await pathsOf(scope, r => r.length >= 2);

    expect(rows.map(row => row.pathname)).toEqual([longest, '/ok']);
  });

  it('suggests the events a site sent, most sessions first, leaving out page views and web vitals', async () => {
    const scope = createScope();
    const twice = crypto.randomUUID();
    await ingestEvents(env, [
      happened(scope, 'signup', { sessionId: twice }),
      happened(scope, 'signup', { sessionId: twice }),
      happened(scope, 'add_to_cart'),
      happened(scope, 'add_to_cart'),
      happened(scope, 'checkout:paid'),
      visit(scope, '/'),
      createWebVitalEvent({
        ...scope,
        name: 'LCP',
        value: 1200,
        pathname: '/',
      }),
    ]);

    const rows = await eventsOf(scope, r => r.length >= 3);

    expect(rows.map(row => [row.event, Number(row.sessions)])).toEqual([
      ['add_to_cart', 2],
      ['checkout:paid', 1],
      ['signup', 1],
    ]);
  });

  it('leaves out events sent only by bots, only more than 90 days ago, or only on another site or tenant', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      happened(scope, 'lately', { daysAgo: 89 }),
      happened(scope, 'long_ago', { daysAgo: 91 }),
      happened(scope, 'crawled', { userAgent: BOT_UA }),
      happened(createSiblingSite(scope), 'sibling'),
      happened(createRivalTenant(scope), 'rival'),
      happened(scope, 'today'),
    ]);

    const rows = await eventsOf(scope, r => r.length >= 2);

    expect(rows.map(row => row.event)).toEqual(['lately', 'today']);
  });

  it('narrows the events to those containing what was typed, ignoring case, 10 unless asked for up to 50', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      happened(scope, 'Signup_Started'),
      happened(scope, 'newsletter_signup'),
      happened(scope, 'newsletter_signup'),
      happened(scope, 'purchase'),
      ...Array.from({ length: 55 }, (_, index) =>
        happened(scope, `event_${String(index).padStart(2, '0')}`)
      ),
    ]);
    await eventsOf(scope, r => r.length >= 10);

    const asked = (params: Record<string, string>) =>
      pipeRows<EventRow>(env, 'seen_event_names', {
        tenant_id: scope.tenantId,
        domain: scope.domain,
        ...params,
      });

    expect((await asked({ search: 'SIGNUP' })).map(row => row.event)).toEqual([
      'newsletter_signup',
      'Signup_Started',
    ]);
    expect(await asked({})).toHaveLength(10);
    expect(await asked({ limit: '3' })).toHaveLength(3);
    expect(await asked({ limit: '1000' })).toHaveLength(50);
  });

  it('suggests only events a funnel step can name: up to 100 letters, digits, _ . : or -', async () => {
    const scope = createScope();
    const longest = 'e'.repeat(100);
    await ingestEvents(env, [
      happened(scope, longest),
      happened(scope, `${longest}e`),
      happened(scope, 'with space'),
      happened(scope, 'café'),
      happened(scope, 'a.b:c-d_e'),
    ]);

    const rows = await eventsOf(scope, r => r.length >= 2);

    expect(rows.map(row => row.event)).toEqual(['a.b:c-d_e', longest]);
  });
});
