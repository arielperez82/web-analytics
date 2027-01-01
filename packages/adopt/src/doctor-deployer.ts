import { type Check, fail, isRecord, ok, warn } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { DEPLOY_PIN, ignoresLogin, LOGIN_IGNORE } from './deploy-directory.ts';
import { DEPLOY_WORKFLOW, deployWorkflowCommits } from './deploy-workflow.ts';
import { isCommit } from './resolve-pin.ts';

type DeployerInputs = {
  readonly files: Files;
  readonly github: AskGithub;
  readonly environment: string;
};

const OLD_PIN = 'tinybird.pin';

const pinFinding = (files: Files, commit: string): Omit<Check, 'name'> => {
  if (!isCommit(commit)) {
    return fail(
      `${DEPLOY_PIN} must hold one full commit hash: run pin <analytics-vN> --deployer.`
    );
  }
  return files.read(OLD_PIN) === undefined
    ? ok(`${DEPLOY_PIN} holds ${commit}.`)
    : fail(`Only ${DEPLOY_PIN} is read now: delete ${OLD_PIN}.`);
};

const checkLoginFile = (files: Files): Check => ({
  name: 'login file',
  ...(ignoresLogin(files.read(LOGIN_IGNORE) ?? '')
    ? ok('Git ignores tinybird/.tinyb, where tb login keeps an admin token.')
    : fail(
        `${LOGIN_IGNORE} must list .tinyb, where tb login keeps an admin token: run pin <analytics-vN> --deployer.`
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
          `${DEPLOY_WORKFLOW} must call web-analytics' deploy-workspace.yml at the commit in ${DEPLOY_PIN}.`
        )),
  };
};

const settingsOf = (environment: string): string =>
  `/environments/${encodeURIComponent(environment)}`;

type Place = 'environment' | 'repo';

const placesOf = async (
  github: AskGithub,
  { environment, setting }: Readonly<Record<'environment' | 'setting', string>>
): Promise<readonly Place[]> => {
  const onEnvironment = await github(`${environment}/${setting}`);
  const onRepo = await github(`/actions/${setting}`);
  return [
    ...(onEnvironment === undefined ? [] : (['environment'] as const)),
    ...(onRepo === undefined ? [] : (['repo'] as const)),
  ];
};

const settingFinding = (
  [place]: readonly Place[],
  what: string
): Omit<Check, 'name'> =>
  place === undefined
    ? fail(`Neither the environment nor the repo has a ${what}.`)
    : ok(`The ${place} has a ${what}.`);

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

const repoTokenFinding = async (
  github: AskGithub,
  places: readonly Place[]
): Promise<Omit<Check, 'name'>> => {
  if (places.includes('environment')) {
    return fail(
      'The repo has a TINYBIRD_TOKEN secret besides the one on the environment, and any branch can use it: delete it.'
    );
  }
  const repo = await github('');
  return isRecord(repo) && repo['private'] === true
    ? warn(
        'TINYBIRD_TOKEN is on the repo, so anyone who can push a branch can use this admin token. ' +
          'A private repo on GitHub Free has no other place for it; on a paid plan, move it to the environment.'
      )
    : fail(
        'TINYBIRD_TOKEN is on the repo, where any branch can use it: move it to the environment.'
      );
};

const missingEnvironment = (
  environment: string,
  {
    branch,
    isPrivate,
  }: { readonly branch: string; readonly isPrivate: boolean }
): Omit<Check, 'name'> =>
  fail(
    `There is no environment ${environment}: create it and let only ${branch} deploy.` +
      (isPrivate
        ? ' A private repo on GitHub Free needs none: set TINYBIRD_HOST and TINYBIRD_TOKEN on the repo instead.'
        : '')
  );

const checkBranchRule = async (
  github: AskGithub,
  environment: string
): Promise<Check> => {
  const name = 'deploy branch rule';
  const settings = settingsOf(environment);
  const repo = await github('');
  const defaultBranch = isRecord(repo) ? String(repo['default_branch']) : '';
  const found = await github(settings);
  if (!isRecord(found)) {
    return {
      name,
      ...missingEnvironment(environment, {
        branch: defaultBranch,
        isPrivate: isRecord(repo) && repo['private'] === true,
      }),
    };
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
    await github(`${settings}/deployment-branch-policies`)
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
  const commit = files.read(DEPLOY_PIN)?.trim() ?? '';
  const settings = settingsOf(environment);
  const hosts = await placesOf(github, {
    environment: settings,
    setting: 'variables/TINYBIRD_HOST',
  });
  const tokens = await placesOf(github, {
    environment: settings,
    setting: 'secrets/TINYBIRD_TOKEN',
  });
  return [
    { name: 'deploy pin', ...pinFinding(files, commit) },
    checkLoginFile(files),
    checkWorkflow(files, commit),
    tokens.includes('repo')
      ? {
          name: 'deploy branch rule',
          ...(await repoTokenFinding(github, tokens)),
        }
      : await checkBranchRule(github, environment),
    { name: 'deploy host', ...settingFinding(hosts, 'TINYBIRD_HOST variable') },
    {
      name: 'deploy token',
      ...settingFinding(tokens, 'TINYBIRD_TOKEN secret'),
    },
  ];
};
