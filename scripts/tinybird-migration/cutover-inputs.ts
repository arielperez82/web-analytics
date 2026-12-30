type Inputs = {
  readonly command: string | undefined;
  readonly host: string | undefined;
  readonly since: string | undefined;
  readonly token: string | undefined;
};

const quoted = (command: string | undefined): string =>
  command === undefined ? 'nothing' : JSON.stringify(command);

const commandProblem = (command: string | undefined): readonly string[] =>
  command === 'plan' || command === 'finish'
    ? []
    : [`command (plan or finish, got ${quoted(command)})`];

const missing = (value: string | undefined, name: string): readonly string[] =>
  value ? [] : [name];

export const missingInputs = ({
  command,
  host,
  since,
  token,
}: Inputs): readonly string[] => [
  ...commandProblem(command),
  ...missing(host, '--host'),
  ...missing(since, '--since'),
  ...missing(token, 'TINYBIRD_TOKEN (not set or empty)'),
];
