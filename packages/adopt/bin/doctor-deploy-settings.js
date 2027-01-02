import { fail, isRecord, ok, warn } from './check.js';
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
const repoTokenFinding = async (github, places, { token, tokenIs }) => {
    if (places.includes('environment')) {
        return fail(`The repo has a ${token} secret besides the one on the environment, and any branch can use it: delete it, unless another workflow needs it.`);
    }
    const repo = await github('');
    return isRecord(repo) && repo['private'] === true
        ? warn(`${token} is on the repo, so anyone who can push a branch can use this ${tokenIs}. ` +
            'A private repo on GitHub Free has no other place for it; on a paid plan, move it to the environment.')
        : fail(`${token} is on the repo, where any branch can use it: move it to the environment.`);
};
const missingEnvironment = (environment, { branch, isPrivate, settings: { token, variables }, }) => fail(`There is no environment ${environment}: create it and let only ${branch} deploy.` +
    (isPrivate
        ? ` A private repo on GitHub Free needs none: set ${[...Object.values(variables), token].join(', ').replace(/, ([^,]*)$/, ' and $1')} on the repo instead.`
        : ''));
const checkBranchRule = async (github, environment, settings) => {
    const name = 'deploy branch rule';
    const place = settingsOf(environment);
    const repo = await github('');
    const defaultBranch = isRecord(repo) ? String(repo['default_branch']) : '';
    const found = await github(place);
    if (!isRecord(found)) {
        return {
            name,
            ...missingEnvironment(environment, {
                branch: defaultBranch,
                isPrivate: isRecord(repo) && repo['private'] === true,
                settings,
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
    const allowed = branchesIn(await github(`${place}/deployment-branch-policies`));
    return {
        name,
        ...(allowed.length === 1 && allowed[0] === defaultBranch
            ? ok(`Only ${defaultBranch} can deploy.`)
            : fail(`The environment allows ${allowed.join(', ') || 'no branch'}: allow ${defaultBranch} and nothing else.`)),
    };
};
export const checkDeploySettings = async ({ github, environment, settings, }) => {
    const { token, variables } = settings;
    const placesIn = (setting) => placesOf(github, { environment: settingsOf(environment), setting });
    const tokens = await placesIn(`secrets/${token}`);
    return [
        tokens.includes('repo')
            ? {
                name: 'deploy branch rule',
                ...(await repoTokenFinding(github, tokens, settings)),
            }
            : await checkBranchRule(github, environment, settings),
        ...(await Promise.all(Object.entries(variables).map(async ([name, variable]) => ({
            name,
            ...settingFinding(await placesIn(`variables/${variable}`), `${variable} variable`),
        })))),
        { name: 'deploy token', ...settingFinding(tokens, `${token} secret`) },
    ];
};
