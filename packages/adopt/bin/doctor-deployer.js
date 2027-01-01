import { fail, isRecord, ok, warn } from './check.js';
import { DEPLOY_PIN, ignoresLogin, LOGIN_IGNORE } from './deploy-directory.js';
import { DEPLOY_WORKFLOW, deployWorkflowCommits } from './deploy-workflow.js';
import { isCommit } from './resolve-pin.js';
const OLD_PIN = 'tinybird.pin';
const pinFinding = (files, commit) => {
    if (!isCommit(commit)) {
        return fail(`${DEPLOY_PIN} must hold one full commit hash: run pin <analytics-vN> --deployer.`);
    }
    return files.read(OLD_PIN) === undefined
        ? ok(`${DEPLOY_PIN} holds ${commit}.`)
        : fail(`Only ${DEPLOY_PIN} is read now: delete ${OLD_PIN}.`);
};
const checkLoginFile = (files) => ({
    name: 'login file',
    ...(ignoresLogin(files.read(LOGIN_IGNORE) ?? '')
        ? ok('Git ignores tinybird/.tinyb, where tb login keeps an admin token.')
        : fail(`${LOGIN_IGNORE} must list .tinyb, where tb login keeps an admin token: run pin <analytics-vN> --deployer.`)),
});
const checkWorkflow = (files, commit) => {
    const used = deployWorkflowCommits(files.read(DEPLOY_WORKFLOW) ?? '');
    const pinned = used.length > 0 && used.every(ref => ref === commit);
    return {
        name: 'deploy workflow',
        ...(pinned
            ? ok(`${DEPLOY_WORKFLOW} runs the pinned commit.`)
            : fail(`${DEPLOY_WORKFLOW} must call web-analytics' deploy-workspace.yml at the commit in ${DEPLOY_PIN}.`)),
    };
};
const settingsOf = (environment) => `/environments/${encodeURIComponent(environment)}`;
const placesOf = async (github, { environment, setting }) => {
    const onEnvironment = await github(`${environment}/${setting}`);
    const onRepo = await github(`/actions/${setting}`);
    return [
        ...(onEnvironment === undefined ? [] : ['environment']),
        ...(onRepo === undefined ? [] : ['repo']),
    ];
};
const settingFinding = ([place], what) => place === undefined
    ? fail(`Neither the environment nor the repo has a ${what}.`)
    : ok(`The ${place} has a ${what}.`);
const branchesIn = (answer) => {
    const policies = isRecord(answer) ? answer['branch_policies'] : [];
    return Array.isArray(policies)
        ? policies.flatMap(policy => {
            if (!isRecord(policy))
                return [];
            const name = String(policy['name']);
            return [policy['type'] === 'tag' ? `tag ${name}` : name];
        })
        : [];
};
const checkProtection = async (github, branch) => {
    const found = await github(`/branches/${encodeURIComponent(branch)}`);
    return isRecord(found) && found['protected'] === true
        ? ok('Only protected branches can deploy.')
        : fail(`The environment is open to protected branches, but ${branch} is not protected: ` +
            `limit the environment to ${branch} by name.`);
};
const repoTokenFinding = async (github, places) => {
    if (places.includes('environment')) {
        return fail('The repo has a TINYBIRD_TOKEN secret besides the one on the environment, and any branch can use it: delete it.');
    }
    const repo = await github('');
    return isRecord(repo) && repo['private'] === true
        ? warn('TINYBIRD_TOKEN is on the repo, so anyone who can push a branch can use this admin token. ' +
            'A private repo on GitHub Free has no other place for it; on a paid plan, move it to the environment.')
        : fail('TINYBIRD_TOKEN is on the repo, where any branch can use it: move it to the environment.');
};
const missingEnvironment = (environment, { branch, isPrivate, }) => fail(`There is no environment ${environment}: create it and let only ${branch} deploy.` +
    (isPrivate
        ? ' A private repo on GitHub Free needs none: set TINYBIRD_HOST and TINYBIRD_TOKEN on the repo instead.'
        : ''));
const checkBranchRule = async (github, environment) => {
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
            ...fail(`Any branch can use the deploy token: limit the environment to ${defaultBranch}.`),
        };
    }
    if (policy['protected_branches'] === true) {
        return { name, ...(await checkProtection(github, defaultBranch)) };
    }
    const allowed = branchesIn(await github(`${settings}/deployment-branch-policies`));
    return {
        name,
        ...(allowed.length === 1 && allowed[0] === defaultBranch
            ? ok(`Only ${defaultBranch} can deploy.`)
            : fail(`The environment allows ${allowed.join(', ') || 'no branch'}: allow ${defaultBranch} and nothing else.`)),
    };
};
export const checkDeployer = async ({ files, github, environment, }) => {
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
