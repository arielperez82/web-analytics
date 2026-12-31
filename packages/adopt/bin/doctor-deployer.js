import { fail, isRecord, ok } from './check.js';
import { DEPLOY_WORKFLOW, deployWorkflowCommits } from './deploy-workflow.js';
import { isCommit } from './resolve-pin.js';
const checkPin = (commit) => ({
    name: 'deploy pin',
    ...(isCommit(commit)
        ? ok(`tinybird.pin holds ${commit}.`)
        : fail('tinybird.pin must hold one full commit hash: run pin <analytics-vN> --deployer.')),
});
const checkWorkflow = (files, commit) => {
    const used = deployWorkflowCommits(files.read(DEPLOY_WORKFLOW) ?? '');
    const pinned = used.length > 0 && used.every(ref => ref === commit);
    return {
        name: 'deploy workflow',
        ...(pinned
            ? ok(`${DEPLOY_WORKFLOW} runs the pinned commit.`)
            : fail(`${DEPLOY_WORKFLOW} must call web-analytics' deploy-workspace.yml at the commit in tinybird.pin.`)),
    };
};
const checkSetting = async ({ github, name, path, what, }) => ({
    name,
    ...((await github(path)) === undefined
        ? fail(`The environment has no ${what}.`)
        : ok(`The environment has a ${what}.`)),
});
const namesOf = (answer) => {
    const policies = isRecord(answer) ? answer['branch_policies'] : [];
    return Array.isArray(policies)
        ? policies.flatMap(policy => isRecord(policy) ? [String(policy['name'])] : [])
        : [];
};
const checkBranchRule = async (github, environment) => {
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
            ...fail(`Any branch can use the deploy token: limit the environment to ${defaultBranch}.`),
        };
    }
    if (policy['protected_branches'] === true) {
        return { name, ...ok('Only protected branches can deploy.') };
    }
    const branches = namesOf(await github(`${environment}/deployment-branch-policies`));
    return {
        name,
        ...(branches.includes(defaultBranch)
            ? ok(`Only ${branches.join(', ')} can deploy.`)
            : fail(`The environment allows ${branches.join(', ') || 'no branch'}, not ${defaultBranch}, so the workflow cannot run.`)),
    };
};
export const checkDeployer = async ({ files, github, environment, }) => {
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
