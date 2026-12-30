import type { Site } from './restamp';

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

export const fallbackSite = ({
  sites,
  tenantId,
}: {
  readonly sites: readonly Site[];
  readonly tenantId: string | undefined;
}): Site | undefined => {
  if (tenantId === undefined) return undefined;
  const site = sites.find(candidate => candidate.tenantId === tenantId);
  if (site === undefined) {
    throw new Error(
      `--default-tenant ${tenantId} is in no site; known tenants: ${sites.map(candidate => candidate.tenantId).join(', ')}`
    );
  }
  return site;
};
