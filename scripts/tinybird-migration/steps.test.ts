import { describe, expect, it } from 'vitest';

import type { OldEvent } from './restamp';
import { replay, restampUntenanted } from './steps';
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
    sql: <Row>() => Promise.resolve(state.stored as unknown as Row[]),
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
        Promise.resolve(
          state.stored.filter(row => {
            if (query.includes("tenant_id != ''")) return row.tenant_id !== '';
            if (query.includes("tenant_id = ''")) return row.tenant_id === '';
            return true;
          }) as unknown as Row[]
        ),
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
