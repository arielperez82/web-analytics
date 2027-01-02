import { type CliResult, type Ports } from './cli-ports.ts';
import { DASHBOARD, pinnedCommit } from './deployable.ts';
import { required } from './settings.ts';
import {
  type Binding,
  type DashboardOwner,
  ownerOf,
  readWorkerOf,
  settingProblems,
  workerTarget,
} from './worker.ts';

type Claim = { readonly repo: string; readonly takeOverFrom: string };

const refuseOwner = (
  owner: DashboardOwner,
  { repo, takeOverFrom }: Claim
): string | undefined => {
  if (owner.kind === 'none') return undefined;
  if (owner.kind === 'unmarked') {
    return takeOverFrom === 'unmarked'
      ? undefined
      : 'This Worker is in use and is unmarked: nothing says which repo deployed it. ' +
          'Use another name, or take over from "unmarked" if its owner agreed to have it replaced.';
  }
  return owner.repo === repo || owner.repo === takeOverFrom
    ? undefined
    : `${owner.repo} deployed this Worker, not ${repo}. Use another name, ` +
        `or take over from "${owner.repo}" if its owner agreed.`;
};

const MAYBE_ANOTHER =
  'If this Worker was not made for the dashboard, use another name: a deploy replaces it.';

const refusalOf = (
  bindings: readonly Binding[] | undefined,
  claim: Claim
): string | undefined => {
  if (bindings === undefined) {
    return (
      'There is no Worker of that name in the account. ' +
      'First check DASHBOARD_WORKER and CLOUDFLARE_ACCOUNT_ID. If they are right, set its settings with wrangler secret put, which makes it.'
    );
  }
  const owner = ownerOf(bindings);
  const problems = settingProblems(bindings);
  return (
    refuseOwner(owner, claim) ??
    (problems.length === 0
      ? undefined
      : [...problems, ...(owner.kind === 'none' ? [MAYBE_ANOTHER] : [])].join(
          ' '
        ))
  );
};

const describe = (owner: DashboardOwner): string => {
  if (owner.kind === 'none') {
    return 'as its first deploy (it only holds settings; this cannot see whether code already runs there)';
  }
  return owner.kind === 'unmarked'
    ? 'over an unmarked Worker'
    : `over what ${owner.repo} deployed at ${owner.commit}`;
};

export const guardDashboard = async (
  { takeOverFrom }: { readonly takeOverFrom: string },
  { env, files, connect }: Pick<Ports, 'connect' | 'env' | 'files'>
): Promise<CliResult> => {
  const repo = required(env, 'GITHUB_REPOSITORY');
  const commit = pinnedCommit(files, DASHBOARD);
  const { account, worker, address } = workerTarget(env);
  const bindings = await readWorkerOf(env, connect)();
  const name = `Worker ${JSON.stringify(worker)} in account ${account}`;
  const refusal = refusalOf(bindings, { repo, takeOverFrom });
  if (refusal !== undefined) throw new Error(`${name}: ${refusal}`);
  return {
    exitCode: 0,
    output: `${name}: ${repo} may deploy ${commit} ${describe(ownerOf(bindings ?? []))}, to be opened at ${address}.\n`,
  };
};
