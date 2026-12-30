import { assertTargetAllowed } from './host-guard';

export type Ingested = { readonly status: number; readonly body: string };

export type Tinybird = {
  readonly host: string;
  readonly sql: <Row>(args: {
    readonly query: string;
    readonly deployment?: 'staging';
  }) => Promise<readonly Row[]>;
  readonly ingest: (args: {
    readonly datasource: string;
    readonly rows: readonly object[];
    readonly token?: string;
  }) => Promise<Ingested>;
};

const CHUNK_ROWS = 2000;

const chunksOf = <Item>(
  items: readonly Item[],
  size: number
): readonly (readonly Item[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  );

export const connect = ({
  host,
  token,
  allowCloudHost,
}: {
  readonly host: string;
  readonly token: string;
  readonly allowCloudHost?: string;
}): Tinybird => {
  assertTargetAllowed(
    allowCloudHost === undefined ? { host } : { host, allowCloudHost }
  );
  const sql: Tinybird['sql'] = async ({ query, deployment }) => {
    const suffix = deployment === 'staging' ? '?__tb__deployment=staging' : '';
    const response = await fetch(`${host}/v0/sql${suffix}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ q: `${query} FORMAT JSONEachRow` }),
    });
    const text = await response.text();
    if (!response.ok)
      throw new Error(`sql failed (${response.status}): ${text.slice(0, 300)}`);
    return text
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as never);
  };
  const ingestChunk = async (
    datasource: string,
    rows: readonly object[],
    bearer: string
  ): Promise<Ingested> => {
    const response = await fetch(
      `${host}/v0/events?name=${datasource}&wait=true`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${bearer}` },
        body: rows.map(row => JSON.stringify(row)).join('\n'),
      }
    );
    return { status: response.status, body: await response.text() };
  };
  const ingest: Tinybird['ingest'] = async ({
    datasource,
    rows,
    token: bearer,
  }) => {
    const results = await Promise.all(
      chunksOf(rows, CHUNK_ROWS).map(chunk =>
        ingestChunk(datasource, chunk, bearer ?? token)
      )
    );
    const failed = results.find(result => result.status >= 300);
    return failed ?? { status: 200, body: `${results.length} chunk(s)` };
  };
  return { host, sql, ingest };
};
