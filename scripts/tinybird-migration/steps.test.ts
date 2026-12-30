import { describe, expect, it } from 'vitest';

import type { OldEvent } from './restamp';
import { exportEvents, replay, restampUntenanted } from './steps';
import type { Tinybird } from './tinybird-api';

const event = (id: string): OldEvent => ({
  timestamp: '2026-12-30 00:00:00',
  session_id: id,
  action: 'page_hit',
  version: '1',
  payload: '{}',
  tenant_id: '',
  domain: '',
});

const columnsOf = ({
  timestamp,
  session_id,
  action,
  version,
  payload,
  tenant_id,
  domain,
}: OldEvent & object): OldEvent => ({
  timestamp,
  session_id,
  action,
  version,
  payload,
  tenant_id,
  domain,
});

const fakeTinybird = ({
  writesLostAtFirst,
}: {
  readonly writesLostAtFirst: number;
}) => {
  const state = {
    stored: [] as OldEvent[],
    writes: 0,
    batches: [] as number[],
  };
  const api: Tinybird = {
    host: 'http://localhost:1',
    sql: <Row>({ query }: { readonly query: string }) =>
      Promise.resolve(answerLike(state.stored, query) as unknown as Row[]),
    ingest: ({ rows }) => {
      state.writes += 1;
      state.batches = [...state.batches, rows.length];
      state.stored =
        state.writes > writesLostAtFirst
          ? [...state.stored, ...rows.map(row => columnsOf(row as OldEvent))]
          : state.stored;
      return Promise.resolve({ status: 200, body: '{"quarantined_rows":0}' });
    },
  };
  return { api, state };
};

const answerLike = (stored: readonly OldEvent[], query: string) => {
  const since = /timestamp >= '([^']+)'/.exec(query)?.[1];
  const window = /BETWEEN '([^']+)' AND '([^']+)'/.exec(query);
  const rows = stored.filter(row => {
    if (query.includes("tenant_id != ''") && row.tenant_id === '') return false;
    if (query.includes("tenant_id = ''") && row.tenant_id !== '') return false;
    if (since !== undefined && row.timestamp < since) return false;
    if (window === null) return true;
    const day = row.timestamp.slice(0, 10);
    return day >= (window[1] ?? '') && day <= (window[2] ?? '');
  });
  if (!query.includes('GROUP BY day')) return rows;
  const counts = rows.reduce<Record<string, number>>((days, row) => {
    const day = row.timestamp.slice(0, 10);
    return { ...days, [day]: (days[day] ?? 0) + 1 };
  }, {});
  return Object.entries(counts)
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([day, n]) => ({ day, n }));
};

const noWait = () => Promise.resolve();

describe('replay', () => {
  it('writes rows that are not stored yet and reports how many', async () => {
    const { api, state } = fakeTinybird({ writesLostAtFirst: 0 });

    const written = await replay({
      api,
      rows: [event('a'), event('b')],
      pause: noWait,
    });

    expect(written).toBe(2);
    expect(state.stored.map(row => row.session_id)).toEqual(['a', 'b']);
  });

  it('writes again when the first write was accepted but did not reach the live table', async () => {
    const { api, state } = fakeTinybird({ writesLostAtFirst: 1 });

    await replay({ api, rows: [event('a'), event('b')], pause: noWait });

    expect(state.stored.map(row => row.session_id)).toEqual(['a', 'b']);
    expect(state.writes).toBe(2);
  });

  it('writes only what is still missing, so a late first write is never duplicated', async () => {
    const { api, state } = fakeTinybird({ writesLostAtFirst: 0 });
    const alreadyThere = event('a');
    state.stored = [alreadyThere];

    await replay({ api, rows: [alreadyThere, event('b')], pause: noWait });

    expect(state.stored.map(row => row.session_id)).toEqual(['a', 'b']);
    expect(state.batches).toEqual([1]);
  });

  it('fails when the rows still are not stored after every attempt', async () => {
    const { api } = fakeTinybird({ writesLostAtFirst: 99 });

    await expect(
      replay({ api, rows: [event('a')], attempts: 3, pause: noWait })
    ).rejects.toThrow(/1 of 1 .*not stored/);
  });

  it('does nothing for no rows', async () => {
    const { api, state } = fakeTinybird({ writesLostAtFirst: 0 });

    expect(await replay({ api, rows: [], pause: noWait })).toBe(0);
    expect(state.writes).toBe(0);
  });
});

describe('replay when the cloud shows a write late', () => {
  const lateTinybird = ({
    visibleAtRead,
  }: {
    readonly visibleAtRead: number;
  }) => {
    const state = {
      stored: [] as OldEvent[],
      written: [] as OldEvent[],
      reads: 0,
      writes: 0,
    };
    const api: Tinybird = {
      host: 'http://localhost:1',
      sql: <Row>({ query }: { readonly query: string }) => {
        state.reads = query.includes('GROUP BY day')
          ? state.reads + 1
          : state.reads;
        const visible =
          state.writes > 0 && state.reads >= visibleAtRead
            ? [...state.stored, ...state.written]
            : state.stored;
        return Promise.resolve(answerLike(visible, query) as unknown as Row[]);
      },
      ingest: ({ rows }) => {
        state.writes += 1;
        state.written = [
          ...state.written,
          ...rows.map(row => columnsOf(row as OldEvent)),
        ];
        return Promise.resolve({ status: 200, body: '{"quarantined_rows":0}' });
      },
    };
    return { api, state };
  };

  it('waits for a slow write to show up and does not write the same rows again', async () => {
    const { api, state } = lateTinybird({ visibleAtRead: 4 });

    await replay({ api, rows: [event('a'), event('b')], pause: noWait });

    expect(state.writes).toBe(1);
    expect(state.written.map(row => row.session_id)).toEqual(['a', 'b']);
  });
});

describe('exportEvents', () => {
  const onDay = (day: string, id: string): OldEvent => ({
    ...event(id),
    timestamp: `${day} 10:00:00`,
  });

  const recording = (stored: readonly OldEvent[]) => {
    const state = { sizes: [] as number[] };
    const api: Tinybird = {
      host: 'http://localhost:1',
      sql: <Row>({ query }: { readonly query: string }) => {
        const rows = answerLike(stored, query);
        state.sizes = query.includes('GROUP BY day')
          ? state.sizes
          : [...state.sizes, rows.length];
        return Promise.resolve(rows as unknown as Row[]);
      },
      ingest: () => Promise.resolve({ status: 200, body: '' }),
    };
    return { api, state };
  };

  const week = [
    onDay('2026-12-01', 'a'),
    onDay('2026-12-01', 'b'),
    onDay('2026-12-02', 'c'),
    onDay('2026-12-02', 'd'),
    onDay('2026-12-03', 'e'),
  ];

  it('returns every row, read in windows so that no single result is more than the window size', async () => {
    const { api, state } = recording(week);

    const rows = await exportEvents({ api, windowRows: 2 });

    expect(rows.map(row => row.session_id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(Math.max(...state.sizes)).toBeLessThanOrEqual(2);
    expect(state.sizes.length).toBeGreaterThan(1);
  });

  it('keeps a day whole even when that day alone is over the window size', async () => {
    const { api } = recording(week);

    const rows = await exportEvents({ api, windowRows: 1 });

    expect(rows).toHaveLength(5);
  });

  it('returns nothing for an empty table', async () => {
    const { api } = recording([]);

    expect(await exportEvents({ api, windowRows: 2 })).toEqual([]);
  });
});

describe('restampUntenanted with a fallback site', () => {
  const alchemist = {
    tenantId: 'the-adaptive-alchemist',
    domain: 'adaptivealchemist.com',
    hosts: ['adaptivealchemist.com'],
  };
  const fromHost = (id: string, host: string): OldEvent => ({
    ...event(id),
    payload: JSON.stringify({ href: `https://${host}/` }),
  });

  const storedWith = (rows: readonly OldEvent[]) => {
    const state = { stored: rows };
    const api: Tinybird = {
      host: 'http://localhost:1',
      sql: <Row>({ query }: { readonly query: string }) =>
        Promise.resolve(answerLike(state.stored, query) as unknown as Row[]),
      ingest: ({ rows }) => {
        state.stored = [
          ...state.stored,
          ...rows.map(row => columnsOf(row as OldEvent)),
        ];
        return Promise.resolve({ status: 200, body: '{"quarantined_rows":0}' });
      },
    };
    return { api, state };
  };

  it('adds a tenanted copy for an event from a host no site claims and keeps the original', async () => {
    const { api, state } = storedWith([fromHost('a', 'rssamp.com')]);

    const report = await restampUntenanted({
      api,
      sites: [alchemist],
      fallback: alchemist,
      pause: noWait,
    });

    expect(report).toMatchObject({ stamped: 1, unmatchedHosts: {} });
    expect(state.stored.map(row => [row.session_id, row.tenant_id])).toEqual([
      ['a', ''],
      ['a', 'the-adaptive-alchemist'],
    ]);
  });

  it('reports the hosts that went to the fallback so the operator can see what was claimed by default', async () => {
    const { api } = storedWith([
      fromHost('a', 'rssamp.com'),
      fromHost('b', 'rssamp.com'),
      fromHost('c', 'adaptivealchemist.com'),
    ]);

    const report = await restampUntenanted({
      api,
      sites: [alchemist],
      fallback: alchemist,
      pause: noWait,
    });

    expect(report).toMatchObject({
      stamped: 3,
      fallbackHosts: { 'rssamp.com': 2 },
    });
  });

  it('leaves events of unclaimed hosts alone when there is no fallback', async () => {
    const { api, state } = storedWith([fromHost('a', 'rssamp.com')]);

    const report = await restampUntenanted({
      api,
      sites: [alchemist],
      pause: noWait,
    });

    expect(report).toMatchObject({
      stamped: 0,
      unmatchedHosts: { 'rssamp.com': 1 },
    });
    expect(state.stored).toHaveLength(1);
  });
});
