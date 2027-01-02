import { pinnedCommit, WORKSPACE } from './deployable.js';
import { checkClient } from './doctor-client.js';
import { checkDashboard } from './doctor-dashboard.js';
import { checkDeployer } from './doctor-deployer.js';
import { checkWorkspace } from './doctor-workspace.js';
import { required } from './settings.js';
const LABELS = {
    ok: 'ok  ',
    fail: 'FAIL',
    skip: 'skip',
    warn: 'WARN',
};
const checksOf = (subject, environment, { env, files, github, connect }) => {
    const host = env['TINYBIRD_HOST'];
    const trackerToken = env['TINYBIRD_TRACKER_TOKEN'];
    if (subject === 'deployer') {
        return checkDeployer({ files, github, environment });
    }
    if (subject === 'dashboard') {
        return checkDashboard({ files, github, environment });
    }
    if (subject === 'workspace') {
        return checkWorkspace({
            repo: required(env, 'GITHUB_REPOSITORY'),
            commit: pinnedCommit(files, WORKSPACE),
            tinybird: connect({
                host: required(env, 'TINYBIRD_HOST'),
                token: required(env, 'TINYBIRD_TOKEN'),
            }),
        });
    }
    return checkClient({
        files,
        github,
        environment,
        ...(host && trackerToken
            ? { tracker: connect({ host, token: trackerToken }) }
            : {}),
    });
};
export const doctor = async ({ subject, environment, }, ports) => {
    const checks = await checksOf(subject, environment, ports);
    const lines = checks.map(({ name, status, detail }) => `${LABELS[status]}  ${name}: ${detail}\n`);
    return {
        exitCode: checks.some(({ status }) => status === 'fail') ? 1 : 0,
        output: lines.join(''),
    };
};
