import { type AskTinybird, type TinybirdAnswer } from './workspace.ts';

type Marker = { readonly repo: string; readonly commit: string };

type FakeWorkspace = {
  readonly name?: string;
  readonly nameAnswer?: TinybirdAnswer;
  readonly datasources?: number;
  readonly live?: Marker;
  readonly staged?: Marker;
  readonly failing?: number;
  readonly liveAnswer?: TinybirdAnswer;
  readonly stagedAnswer?: TinybirdAnswer;
};

export const marker = (repo: string, commit: string): Marker => ({
  repo,
  commit,
});

const markerAnswer = (found: Marker | undefined, missing: TinybirdAnswer) =>
  found === undefined ? missing : { status: 200, body: { data: [found] } };

export const fakeWorkspace =
  ({
    name = 'some_workspace',
    nameAnswer = { status: 200, body: { name } },
    datasources = 0,
    live,
    staged,
    failing,
    liveAnswer,
    stagedAnswer,
  }: FakeWorkspace): AskTinybird =>
  ({ path }) => {
    const answers: Readonly<Record<string, TinybirdAnswer>> = {
      '/v1/workspace': nameAnswer,
      '/v0/datasources': {
        status: 200,
        body: {
          datasources: Array.from({ length: datasources }, (_, index) => ({
            name: `table_${String(index)}`,
          })),
        },
      },
      '/v0/pipes/deployed_from.json':
        liveAnswer ??
        markerAnswer(live, {
          status: 404,
          body: { error: "The pipe 'deployed_from' does not exist" },
        }),
      '/v0/pipes/deployed_from.json?__tb__deployment=staging':
        stagedAnswer ??
        markerAnswer(staged, {
          status: 400,
          body: { error: 'No staging deployment found' },
        }),
    };
    return Promise.resolve(
      failing === undefined
        ? (answers[path] ?? { status: 404, body: {} })
        : { status: failing, body: { error: 'no' } }
    );
  };
