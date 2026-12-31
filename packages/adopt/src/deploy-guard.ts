import {
  type AskTinybird,
  type Deployment,
  liveDeployment,
  stagedDeployment,
  workspaceName,
} from './workspace.ts';

export type DeployStage = 'promote' | 'stage';

type GuardInputs = {
  readonly stage: DeployStage;
  readonly repo: string;
  readonly commit: string;
  readonly takeOverFrom?: string;
  readonly tinybird: AskTinybird;
};

type Claim = Pick<GuardInputs, 'commit' | 'repo' | 'takeOverFrom'>;

const refuseLive = (
  live: Deployment,
  { repo, takeOverFrom }: Claim
): string | undefined => {
  if (live.kind === 'none') return undefined;
  if (live.kind === 'unmarked') {
    return takeOverFrom === 'unmarked'
      ? undefined
      : 'This workspace already holds tables and is unmarked: nothing says which repo deployed it. ' +
          'Moving its data needs a person; follow docs/tinybird-migration.md in arielperez82/web-analytics, then take over from "unmarked".';
  }
  return live.repo === repo || live.repo === takeOverFrom
    ? undefined
    : `${live.repo} deployed this workspace, not ${repo}. Use a workspace of your own, ` +
        `or take over from "${live.repo}" if its owner agreed.`;
};

const refuseStagedByOther = (
  staged: Deployment,
  { repo, takeOverFrom }: Claim
): string | undefined => {
  if (staged.kind === 'none') return undefined;
  if (staged.kind === 'unmarked') {
    return (
      'A deployment is staged by hand here, and it may be a migration in progress. ' +
      'Whoever staged it must promote or discard it first.'
    );
  }
  return staged.repo === repo || staged.repo === takeOverFrom
    ? undefined
    : `${staged.repo} has a deployment staged here. Wait until it is promoted or discarded.`;
};

const refuseStagedToPromote = (
  staged: Deployment,
  { repo, commit }: Claim
): string | undefined => {
  if (staged.kind === 'none') return 'Nothing is staged: run stage first.';
  return staged.kind === 'owned' &&
    staged.repo === repo &&
    staged.commit === commit
    ? undefined
    : `What is staged is not ${commit} from ${repo}: stage again before promoting.`;
};

const describeLive = (live: Deployment): string => {
  if (live.kind === 'none') return 'an empty workspace';
  return live.kind === 'unmarked'
    ? 'an unmarked workspace'
    : `the workspace ${live.repo} deployed at ${live.commit}`;
};

export const guardDeploy = async ({
  stage,
  tinybird,
  ...claim
}: GuardInputs): Promise<string> => {
  const workspace = `Workspace ${JSON.stringify(await workspaceName(tinybird))}`;
  const live = await liveDeployment(tinybird);
  const staged = await stagedDeployment(tinybird);
  const refusal =
    refuseLive(live, claim) ??
    refuseStagedByOther(staged, claim) ??
    (stage === 'promote' ? refuseStagedToPromote(staged, claim) : undefined);
  if (refusal !== undefined) throw new Error(`${workspace}: ${refusal}`);
  return `${workspace}: ${claim.repo} may ${stage} ${claim.commit} over ${describeLive(live)}.`;
};
