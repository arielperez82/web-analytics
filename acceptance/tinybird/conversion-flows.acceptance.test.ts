import { describe, expect, inject, it } from 'vitest';

import { MAX_FLOW_PAGES_PER_STEP } from '../../apps/dashboard/src/lib/conversion-paths';
import {
  CONVERSION_FLOW_MAX_PAGES_PER_STEP,
  CONVERSION_FLOW_PAGES_PER_STEP,
} from '../../apps/tinybird/src/endpoints';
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

type FlowRow = {
  from_column: number;
  from_step: string;
  to_column: number;
  to_step: string;
  sessions: number | string;
  share_percent: number;
  from_sessions: number | string;
  from_share_percent: number;
  to_sessions: number | string;
  to_share_percent: number;
  conversions: number | string;
};

type Goal = Readonly<Record<string, string>>;

const THANKS: Goal = { goal_path: '/thanks' };

describe.concurrent('conversion flows', () => {
  const env = inject('tinybird');

  const visitAs = (
    scope: Scope,
    userAgent: string | undefined,
    paths: readonly string[]
  ): readonly AnalyticsEventRow[] => {
    const sessionId = crypto.randomUUID();
    return paths.map((pathname, index) =>
      createPageHitEvent({
        ...scope,
        pathname,
        sessionId,
        offsetSeconds: index * 30,
        ...(userAgent === undefined ? {} : { userAgent }),
      })
    );
  };

  const visit = (scope: Scope, ...paths: readonly string[]) =>
    visitAs(scope, undefined, paths);

  const times = (
    count: number,
    events: () => readonly AnalyticsEventRow[]
  ): readonly AnalyticsEventRow[] =>
    Array.from({ length: count }, () => events()).flat();

  const flowsTo = (
    scope: Scope,
    goal: Goal,
    isReady: (rows: readonly FlowRow[]) => boolean,
    params: Record<string, string> = {}
  ) =>
    waitForRow(
      () =>
        pipeRows<FlowRow>(env, 'conversion_flows', {
          tenant_id: scope.tenantId,
          domain: scope.domain,
          ...goal,
          ...params,
        }),
      isReady
    );

  const atLeast = (count: number) => (rows: readonly FlowRow[]) =>
    rows.length >= count;

  const flows = (rows: readonly FlowRow[]) =>
    rows.map(row => [
      `${row.from_step}@${String(row.from_column)}`,
      `${row.to_step}@${String(row.to_column)}`,
      Number(row.sessions),
    ]);

  it('follows converting sessions step by step to the goal, counting columns back from the goal, from the left first and most sessions first', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...times(2, () => visit(scope, '/home', '/pricing', '/thanks')),
      ...visit(scope, '/blog', '/thanks'),
      ...visit(scope, '/home', '/pricing'),
    ]);

    const rows = await flowsTo(scope, THANKS, atLeast(5));

    expect(flows(rows)).toEqual([
      ['(entry)@3', '/home@2', 2],
      ['/home@2', '/pricing@1', 2],
      ['(entry)@2', '/blog@1', 1],
      ['/pricing@1', '(goal)@0', 2],
      ['/blog@1', '(goal)@0', 1],
    ]);
  });

  it('gives each flow and both its ends their sessions and share of the converting sessions', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...times(3, () => visit(scope, '/a', '/thanks')),
      ...visit(scope, '/b', '/thanks'),
    ]);

    const rows = await flowsTo(scope, THANKS, atLeast(4));
    const flow = rows.find(
      row => row.from_step === '/a' && row.to_step === '(goal)'
    );

    expect(flow).toMatchObject({
      sessions: 3,
      share_percent: 75,
      from_sessions: 3,
      from_share_percent: 75,
      to_sessions: 4,
      to_share_percent: 100,
      conversions: 4,
    });
  });

  it('starts a path that began further back than the depth at an (earlier) step', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...visit(scope, '/a', '/b', '/c', '/d', '/thanks'),
    ]);

    const rows = await flowsTo(scope, THANKS, atLeast(4));

    expect(flows(rows)).toEqual([
      ['(earlier)@4', '/b@3', 1],
      ['/b@3', '/c@2', 1],
      ['/c@2', '/d@1', 1],
      ['/d@1', '(goal)@0', 1],
    ]);
  });

  it('groups the pages past the busiest of each column into (other), so the flows still add up', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...times(3, () => visit(scope, '/a', '/x', '/thanks')),
      ...visit(scope, '/b', '/y', '/thanks'),
      ...visit(scope, '/c', '/y', '/thanks'),
    ]);

    const rows = await flowsTo(scope, THANKS, atLeast(6), {
      pages_per_step: '1',
    });

    expect(flows(rows)).toEqual([
      ['(entry)@3', '/a@2', 3],
      ['(entry)@3', '(other)@2', 2],
      ['/a@2', '/x@1', 3],
      ['(other)@2', '(other)@1', 2],
      ['/x@1', '(goal)@0', 3],
      ['(other)@1', '(goal)@0', 2],
    ]);
    expect(
      rows.find(row => row.to_step === '(other)' && row.to_column === 1)
    ).toMatchObject({ to_sessions: 2, from_sessions: 2 });
  });
  it('keeps six pages a column by default and at most ten when asked', async () => {
    const scope = createScope();
    const pagesBeforeGoal = Array.from(
      { length: CONVERSION_FLOW_MAX_PAGES_PER_STEP + 1 },
      (_, index) => `/p${String(index).padStart(2, '0')}`
    );
    await ingestEvents(env, [
      ...pagesBeforeGoal.flatMap(page => visit(scope, page, '/thanks')),
    ]);
    const intoGoal = (rows: readonly FlowRow[]) =>
      rows.filter(row => row.to_step === '(goal)').map(row => row.from_step);

    const byDefault = await flowsTo(scope, THANKS, atLeast(14));
    const most = await flowsTo(scope, THANKS, atLeast(22), {
      pages_per_step: String(CONVERSION_FLOW_MAX_PAGES_PER_STEP),
    });

    expect(CONVERSION_FLOW_PAGES_PER_STEP).toBe(6);
    expect(intoGoal(byDefault)).toEqual([
      '(other)',
      ...pagesBeforeGoal.slice(0, CONVERSION_FLOW_PAGES_PER_STEP),
    ]);
    expect(intoGoal(most)).toEqual([
      '(other)',
      ...pagesBeforeGoal.slice(0, CONVERSION_FLOW_MAX_PAGES_PER_STEP),
    ]);
  });

  it('follows as many pages back as the depth asked for, and a session that landed on the goal from its entry', async () => {
    const scope = createScope();
    await ingestEvents(env, [
      ...visit(scope, '/a', '/b', '/c', '/d', '/e', '/f', '/thanks'),
      ...visit(scope, '/thanks'),
    ]);

    const rows = await flowsTo(scope, THANKS, atLeast(7), { depth: '5' });

    expect(flows(rows)).toEqual([
      ['(earlier)@6', '/b@5', 1],
      ['/b@5', '/c@4', 1],
      ['/c@4', '/d@3', 1],
      ['/d@3', '/e@2', 1],
      ['/e@2', '/f@1', 1],
      ['(entry)@1', '(goal)@0', 1],
      ['/f@1', '(goal)@0', 1],
    ]);
  });

  it('leaves bots out, and never follows another tenant or a sibling site', async () => {
    const mine = createScope();
    const bot =
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
    await ingestEvents(env, [
      ...visit(mine, '/mine', '/thanks'),
      ...visitAs(mine, bot, ['/crawler', '/thanks']),
      ...visit(createRivalTenant(mine), '/secret', '/thanks'),
      ...visit(createSiblingSite(mine), '/sibling', '/thanks'),
    ]);
    await flowsTo(mine, THANKS, atLeast(4), { include_bots: '1' });

    const rows = await flowsTo(mine, THANKS, atLeast(2));

    expect(flows(rows)).toEqual([
      ['(entry)@2', '/mine@1', 1],
      ['/mine@1', '(goal)@0', 1],
    ]);
  });

  it('has no flows when no session converted', async () => {
    const scope = createScope();
    await ingestEvents(env, [...visit(scope, '/a', '/b')]);

    const rows = await pipeRows<FlowRow>(env, 'conversion_flows', {
      tenant_id: scope.tenantId,
      domain: scope.domain,
      ...THANKS,
    });

    expect(rows).toEqual([]);
  });

  it('uses the same most pages per step as the dashboard proxy', () => {
    expect(CONVERSION_FLOW_MAX_PAGES_PER_STEP).toBe(MAX_FLOW_PAGES_PER_STEP);
  });

  describe('refuses what conversion paths refuse, and a column of no pages or too many', () => {
    const refused = (params: Record<string, string>) =>
      pipeRows<FlowRow>(env, 'conversion_flows', {
        tenant_id: createScope().tenantId,
        ...params,
      });

    it.each([
      [{}, /failed with 400.*Give exactly one of goal_path, goal_event/s],
      [{ ...THANKS, depth: '6' }, /failed with 400.*depth must be 1 to 5/s],
      [
        { ...THANKS, date_from: '2025-01-01', date_to: '2026-12-31' },
        /failed with 400.*Conversion paths cover at most 366 days/s,
      ],
      [
        { ...THANKS, pages_per_step: '0' },
        /failed with 400.*pages_per_step must be 1 to 10/s,
      ],
      [
        { ...THANKS, pages_per_step: '11' },
        /failed with 400.*pages_per_step must be 1 to 10/s,
      ],
    ])('%o', async (params, refusal) => {
      await expect(refused(params)).rejects.toThrow(refusal);
    });
  });
});
