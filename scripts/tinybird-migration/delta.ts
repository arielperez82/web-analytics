import { createHash } from 'node:crypto';

export type Keyed = { readonly key: string };

export const missingFrom = <Row extends Keyed>({
  live,
  keptKeys,
}: {
  readonly live: readonly Row[];
  readonly keptKeys: readonly string[];
}): readonly Row[] => {
  const budget = new Map<string, number>();
  keptKeys.forEach(key => budget.set(key, (budget.get(key) ?? 0) + 1));
  return live.filter(row => {
    const left = budget.get(row.key) ?? 0;
    budget.set(row.key, Math.max(left - 1, 0));
    return left === 0;
  });
};

export type KeyedColumns = {
  readonly timestamp: string;
  readonly session_id: string | null;
  readonly action: string;
  readonly version: string;
  readonly payload: string;
  readonly tenant_id: string;
  readonly domain: string;
};

const digest = (parts: readonly (string | null)[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export const rowKey = (row: KeyedColumns): string =>
  digest([
    row.timestamp,
    row.session_id,
    row.action,
    row.version,
    row.payload,
    row.tenant_id,
    row.domain,
  ]);

export const identityKey = (row: KeyedColumns): string =>
  digest([row.timestamp, row.session_id, row.action, row.version, row.payload]);
