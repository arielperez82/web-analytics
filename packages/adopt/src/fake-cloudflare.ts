import { type AskTinybird } from './workspace.ts';

export type Binding = {
  readonly name: string;
  readonly type: string;
  readonly text?: string;
};

const refusal = (status: number) => ({
  status,
  body: { success: false, errors: [{ code: 10007, message: 'no' }] },
});

export const fakeCloudflare =
  ({
    path: known,
    bindings,
    status,
  }: {
    readonly path: string;
    readonly bindings: readonly Binding[];
    readonly status?: number;
  }): AskTinybird =>
  ({ path }) => {
    if (path !== known) return Promise.resolve(refusal(404));
    return Promise.resolve(
      status === undefined
        ? { status: 200, body: { success: true, result: { bindings } } }
        : refusal(status)
    );
  };
