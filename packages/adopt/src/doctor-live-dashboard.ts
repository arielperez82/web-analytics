import { type Check, fail, ok } from './check.ts';
import { type Visit } from './cli-ports.ts';
import { checkSignIn } from './doctor-sign-in.ts';
import {
  type Binding,
  type DashboardOwner,
  ownerOf,
  type ReadWorker,
  settingProblems,
} from './worker.ts';

const describe = (owner: DashboardOwner): string => {
  if (owner.kind === 'none') return 'No dashboard is live';
  return owner.kind === 'unmarked'
    ? 'What is live says nothing about which repo or commit it is from'
    : `${owner.repo} at ${owner.commit} is live`;
};

const checkLive = (
  bindings: readonly Binding[],
  { repo, commit }: { readonly repo: string; readonly commit: string }
): Check => {
  const owner = ownerOf(bindings);
  const current =
    owner.kind === 'owned' && owner.repo === repo && owner.commit === commit;
  return {
    name: 'live commit',
    ...(current
      ? ok(`${describe(owner)}, as pinned.`)
      : fail(`${describe(owner)}; ${repo} pins ${commit}.`)),
  };
};

const checkSettings = (bindings: readonly Binding[]): Check => {
  const problems = settingProblems(bindings);
  return {
    name: 'dashboard settings',
    ...(problems.length === 0
      ? ok('The Worker has the settings that signing in needs.')
      : fail(problems.join(' '))),
  };
};

export const checkLiveDashboard = async ({
  repo,
  commit,
  address,
  readWorker,
  visit,
}: {
  readonly repo: string;
  readonly commit: string;
  readonly address: string;
  readonly readWorker: ReadWorker;
  readonly visit: Visit;
}): Promise<readonly Check[]> => {
  const bindings = (await readWorker()) ?? [];
  return [
    checkLive(bindings, { repo, commit }),
    checkSettings(bindings),
    ...(await checkSignIn({ address, visit })),
  ];
};
