import { identityKey, missingFrom, rowKey } from './delta';
import { type OldEvent, restamp, type Site, toStoredRow } from './restamp';
import type { Tinybird } from './tinybird-api';

const COLUMNS =
  'timestamp, session_id, action, version, payload, tenant_id, domain';

const WINDOW_ROWS = 10000;

type Day = { readonly day: string; readonly n: number };

type DayWindow = {
  readonly first: string;
  readonly last: string;
  readonly rows: number;
};

const windowsOf = ({
  days,
  windowRows,
}: {
  readonly days: readonly Day[];
  readonly windowRows: number;
}): readonly DayWindow[] =>
  days.reduce<readonly DayWindow[]>((windows, { day, n }) => {
    const current = windows.at(-1);
    return current === undefined || current.rows + n > windowRows
      ? [...windows, { first: day, last: day, rows: n }]
      : [
          ...windows.slice(0, -1),
          { ...current, last: day, rows: current.rows + n },
        ];
  }, []);

export const exportEvents = async ({
  api,
  where = '1',
  deployment,
  windowRows = WINDOW_ROWS,
}: {
  readonly api: Tinybird;
  readonly where?: string;
  readonly deployment?: 'staging';
  readonly windowRows?: number;
}): Promise<readonly OldEvent[]> => {
  const staged = deployment === undefined ? {} : { deployment };
  const days = await api.sql<Day>({
    query: `SELECT toString(toDate(timestamp)) AS day, count() AS n FROM analytics_events WHERE ${where} GROUP BY day ORDER BY day`,
    ...staged,
  });
  const pages = await windowsOf({ days, windowRows }).reduce<
    Promise<readonly (readonly OldEvent[])[]>
  >(
    async (read, { first, last }) => [
      ...(await read),
      await api.sql<OldEvent>({
        query: `SELECT ${COLUMNS} FROM analytics_events WHERE (${where}) AND toDate(timestamp) BETWEEN '${first}' AND '${last}' ORDER BY timestamp`,
        ...staged,
      }),
    ],
    Promise.resolve([])
  );
  return pages.flat();
};

export const findMissing = async ({
  live,
  staged,
  since,
}: {
  readonly live: Tinybird;
  readonly staged: Tinybird;
  readonly since: string;
}): Promise<readonly OldEvent[]> => {
  const where = `timestamp >= '${since}'`;
  const [liveRows, stagedRows] = await Promise.all([
    exportEvents({ api: live, where }),
    exportEvents({ api: staged, where, deployment: 'staging' }),
  ]);
  return missingFrom({
    live: liveRows.map(row => ({ row, key: rowKey(row) })),
    keptKeys: stagedRows.map(rowKey),
  }).map(({ row }) => row);
};

const SETTLE_MS = 5000;

const settle = (): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, SETTLE_MS));

const SETTLE_CHECKS = 6;

export const replay = async ({
  api,
  rows,
  attempts = 12,
  settleChecks = SETTLE_CHECKS,
  pause = settle,
}: {
  readonly api: Tinybird;
  readonly rows: readonly OldEvent[];
  readonly attempts?: number;
  readonly settleChecks?: number;
  readonly pause?: () => Promise<void>;
}): Promise<number> => {
  if (rows.length === 0) return 0;
  const since = rows.reduce(
    (earliest, row) => (row.timestamp < earliest ? row.timestamp : earliest),
    rows[0]?.timestamp ?? ''
  );
  const keyed = rows.map(row => ({ row, key: rowKey(row) }));
  const notStored = async (): Promise<readonly OldEvent[]> =>
    missingFrom({
      live: keyed,
      keptKeys: (
        await exportEvents({ api, where: `timestamp >= '${since}'` })
      ).map(rowKey),
    }).map(({ row }) => row);
  const write = async (pending: readonly OldEvent[]): Promise<void> => {
    const result = await api.ingest({
      datasource: 'analytics_events',
      rows: pending.map(toStoredRow),
    });
    if (result.status >= 300)
      throw new Error(
        `replay failed (${result.status}): ${result.body.slice(0, 300)}`
      );
  };
  const stillMissing = async (checks: number): Promise<readonly OldEvent[]> => {
    await pause();
    const pending = await notStored();
    return pending.length === 0 || checks <= 1
      ? pending
      : stillMissing(checks - 1);
  };
  const attempt = async (
    made: number,
    pending: readonly OldEvent[]
  ): Promise<void> => {
    if (pending.length === 0) return;
    if (made === attempts)
      throw new Error(
        `${pending.length} of ${rows.length} replayed rows are still not stored after ${attempts} attempts`
      );
    await write(pending);
    return attempt(made + 1, await stillMissing(settleChecks));
  };
  await attempt(0, await notStored());
  return rows.length;
};

export type RestampReport = {
  readonly untenanted: number;
  readonly alreadyHadCopy: number;
  readonly stamped: number;
  readonly unmatchedHosts: Readonly<Record<string, number>>;
  readonly fallbackHosts: Readonly<Record<string, number>>;
};

export const restampUntenanted = async ({
  api,
  sites,
  fallback,
  pause,
}: {
  readonly api: Tinybird;
  readonly sites: readonly Site[];
  readonly fallback?: Site;
  readonly pause?: () => Promise<void>;
}): Promise<RestampReport> => {
  const [untenanted, tenanted] = await Promise.all([
    exportEvents({ api, where: "tenant_id = ''" }),
    exportEvents({ api, where: "tenant_id != ''" }),
  ]);
  const copies = new Set(tenanted.map(identityKey));
  const results = untenanted.map(event => ({
    event,
    result: restamp({ sites, ...(fallback && { fallback }) })(event),
  }));
  const pending = results.flatMap(({ event, result }) =>
    result.kind === 'stamped' && !copies.has(identityKey(event))
      ? [result.event]
      : []
  );
  await replay({ api, rows: pending, ...(pause && { pause }) });
  const unmatchedHosts = results.reduce<Record<string, number>>(
    (counts, { result }) =>
      result.kind === 'unmatched'
        ? { ...counts, [result.host]: (counts[result.host] ?? 0) + 1 }
        : counts,
    {}
  );
  const fallbackHosts = results.reduce<Record<string, number>>(
    (counts, { result }) =>
      result.kind === 'stamped' && result.fallbackFor !== undefined
        ? {
            ...counts,
            [result.fallbackFor]: (counts[result.fallbackFor] ?? 0) + 1,
          }
        : counts,
    {}
  );
  return {
    untenanted: untenanted.length,
    alreadyHadCopy: results.filter(
      ({ event, result }) =>
        result.kind === 'stamped' && copies.has(identityKey(event))
    ).length,
    stamped: pending.length,
    unmatchedHosts,
    fallbackHosts,
  };
};
