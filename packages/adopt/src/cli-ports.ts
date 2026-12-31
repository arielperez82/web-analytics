import { type ListRemoteTag } from './resolve-pin.ts';
import { type AskTinybird } from './workspace.ts';

export type Files = {
  readonly read: (path: string) => string | undefined;
  readonly write: (path: string, content: string) => void;
};

export type Environment = Readonly<Record<string, string | undefined>>;

export type Ports = {
  readonly env: Environment;
  readonly files: Files;
  readonly listRemoteTag: ListRemoteTag;
  readonly connect: (workspace: {
    readonly host: string;
    readonly token: string;
  }) => AskTinybird;
};

export type CliResult = {
  readonly exitCode: number;
  readonly output: string;
};
