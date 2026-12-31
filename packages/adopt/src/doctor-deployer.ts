import { type Check, fail, isRecord, ok } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { DEPLOY_WORKFLOW, deployWorkflowCommits } from './deploy-workflow.ts';
import { isCommit } from './resolve-pin.ts';

type DeployerInputs = {
  readonly files: Files;
  readonly github: AskGithub;
  readonly environment: string;
};

const checkPin = (commit: string): Check => ({
  name: 'deploy pin',
  ...(isCommit(commit)
    ? ok(`tinybird.pin holds ${commit}.`)
    : fail(
        'tinybird.pin must hold one full commit hash: run pin <analytics-vN> --deployer.'
      )),
});

const checkWorkflow = (files: Files, commit: string): Check => {
  const used = deployWorkflowCommits(files.read(DEPLOY_WORKFLOW) ?? '');
  const pinned = used.length > 0 && used.every(ref => ref === commit);
  return {
    name: 'deploy workflow',
    ...(pinned
      ? ok(`${DEPLOY_WORKFLOW} runs the pinned commit.`)
      : fail(
          `${DEPLOY_WORKFLOW} must call web-analytics' deploy-workspace.yml at the commit in tinybird.pin.`
        )),
  };
};

const checkSetting = async ({
  github,
  name,
  path,
  what,
}: {
  readonly github: AskGithub;
  readonly name: string;
  readonly path: string;
  readonly what: string;
}): Promise<Check> => ({
  name,
  ...((await github(path)) === undefined
    ? fail(`The environment has no ${what}.`)
    : ok(`The environment has a ${what}.`)),
});

const branchesIn = (answer: unknown): readonly string[] => {
  const policies = isRecord(answer) ? answer['branch_policies'] : [];
  return Array.isArray(policies)
    ? policies.flatMap(policy => {
        if (!isRecord(policy)) return [];
        const name = String(policy['name']);
        return [policy['type'] === 'tag' ? `tag ${name}` : name];
      })
    : [];
};

const checkProtection = async (
  github: AskGithub,
  branch: string
): Promise<Omit<Check, 'name'>> => {
  const found = await github(`/branches/${encodeURIComponent(branch)}`);
  return isRecord(found) && found['protected'] === true
    ? ok('Only protected branches can deploy.')
    : fail(
        `The environment is open to protected branches, but ${branch} is not protected: ` +
          `limit the environment to ${branch} by name.`
      );
};

const checkBranchRule = async (
  github: AskGithub,
  environment: string
): Promise<Check> => {
  const name = 'deploy branch rule';
  const repo = await github('');
  const defaultBranch = isRecord(repo) ? String(repo['default_branch']) : '';
  const found = await github(environment);
  if (!isRecord(found)) {
    return { name, ...fail('There is no such environment.') };
  }
  const policy = found['deployment_branch_policy'];
  if (!isRecord(policy)) {
    return {
      name,
      ...fail(
        `Any branch can use the deploy token: limit the environment to ${defaultBranch}.`
      ),
    };
  }
  if (policy['protected_branches'] === true) {
    return { name, ...(await checkProtection(github, defaultBranch)) };
  }
  const allowed = branchesIn(
    await github(`${environment}/deployment-branch-policies`)
  );
  return {
    name,
    ...(allowed.length === 1 && allowed[0] === defaultBranch
      ? ok(`Only ${defaultBranch} can deploy.`)
      : fail(
          `The environment allows ${allowed.join(', ') || 'no branch'}: allow ${defaultBranch} and nothing else.`
        )),
  };
};

export const checkDeployer = async ({
  files,
  github,
  environment,
}: DeployerInputs): Promise<readonly Check[]> => {
  const commit = files.read('tinybird.pin')?.trim() ?? '';
  const settings = `/environments/${encodeURIComponent(environment)}`;
  return [
    checkPin(commit),
    checkWorkflow(files, commit),
    await checkBranchRule(github, settings),
    await checkSetting({
      github,
      name: 'deploy host',
      path: `${settings}/variables/TINYBIRD_HOST`,
      what: 'TINYBIRD_HOST variable',
    }),
    await checkSetting({
      github,
      name: 'deploy token',
      path: `${settings}/secrets/TINYBIRD_TOKEN`,
      what: 'TINYBIRD_TOKEN secret',
    }),
  ];
};
