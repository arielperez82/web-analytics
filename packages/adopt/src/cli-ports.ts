import { type ListRemoteTag } from './resolve-pin.ts';
import { type AskTinybird } from './workspace.ts';

export type Files = {
  readonly read: (path: string) => string | undefined;
  readonly write: (path: string, content: string) => void;
  readonly list: (dir: string) => readonly string[];
};

// Undefined means GitHub has nothing at that path of the current repo.
export type AskGithub = (path: string) => Promise<unknown>;

// Opens a page as anyone could. Status 0 means nothing answered.
export type Visit = (
  url: string
) => Promise<{ readonly status: number; readonly body: unknown }>;

export type Environment = Readonly<Record<string, string | undefined>>;

export type Ports = {
  readonly env: Environment;
  readonly files: Files;
  readonly github: AskGithub;
  readonly listRemoteTag: ListRemoteTag;
  readonly visit: Visit;
  readonly connect: (workspace: {
    readonly host: string;
    readonly token: string;
  }) => AskTinybird;
};

export type CliResult = {
  readonly exitCode: number;
  readonly output: string;
};
