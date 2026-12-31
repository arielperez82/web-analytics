export type TinybirdRequest = {
  readonly path: string;
  readonly method?: 'GET' | 'POST';
};

export type TinybirdAnswer = {
  readonly status: number;
  readonly body: unknown;
};

export type AskTinybird = (request: TinybirdRequest) => Promise<TinybirdAnswer>;

export type Deployment =
  | { readonly kind: 'none' }
  | { readonly kind: 'owned'; readonly repo: string; readonly commit: string }
  | { readonly kind: 'unmarked' };

const MARKER = '/v0/pipes/deployed_from.json';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const listOf = (body: unknown, field: string): readonly unknown[] => {
  const list = isRecord(body) ? body[field] : undefined;
  if (!Array.isArray(list)) {
    throw new Error(`Tinybird answered without a list of ${field}.`);
  }
  return list;
};

const refused = ({ status }: TinybirdAnswer, path: string): Error =>
  new Error(`Tinybird answered ${String(status)} for ${path}.`);

export const workspaceName = async (tinybird: AskTinybird): Promise<string> => {
  const path = '/v1/workspace';
  const answer = await tinybird({ path });
  if (answer.status !== 200) throw refused(answer, path);
  const name = isRecord(answer.body) ? answer.body['name'] : undefined;
  if (typeof name !== 'string' || name === '') {
    throw new Error('Tinybird answered without the name of the workspace.');
  }
  return name;
};

const deploymentOf = (body: unknown): Deployment => {
  const [row] = listOf(body, 'data');
  if (
    !isRecord(row) ||
    typeof row['repo'] !== 'string' ||
    typeof row['commit'] !== 'string'
  ) {
    throw new Error('Tinybird answered with a marker that cannot be read.');
  }
  return row['repo'] === ''
    ? { kind: 'unmarked' }
    : { kind: 'owned', repo: row['repo'], commit: row['commit'] };
};

const holdsTables = async (tinybird: AskTinybird): Promise<boolean> => {
  const path = '/v0/datasources';
  const answer = await tinybird({ path });
  if (answer.status !== 200) throw refused(answer, path);
  return listOf(answer.body, 'datasources').length > 0;
};

export const liveDeployment = async (
  tinybird: AskTinybird
): Promise<Deployment> => {
  const answer = await tinybird({ path: MARKER });
  if (answer.status === 200) return deploymentOf(answer.body);
  if (answer.status !== 404) throw refused(answer, MARKER);
  return (await holdsTables(tinybird))
    ? { kind: 'unmarked' }
    : { kind: 'none' };
};

export const stagedDeployment = async (
  tinybird: AskTinybird
): Promise<Deployment> => {
  const path = `${MARKER}?__tb__deployment=staging`;
  const answer = await tinybird({ path });
  if (answer.status === 200) return deploymentOf(answer.body);
  if (answer.status === 404) return { kind: 'unmarked' };
  const nothingStaged =
    answer.status === 400 &&
    isRecord(answer.body) &&
    String(answer.body['error']).includes('No staging deployment');
  if (!nothingStaged) throw refused(answer, path);
  return { kind: 'none' };
};
