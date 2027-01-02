import { DASHBOARD, pinnedCommit, WORKSPACE } from './deployable.js';
import { checkClient } from './doctor-client.js';
import { checkDashboard } from './doctor-dashboard.js';
import { checkDeployer } from './doctor-deployer.js';
import { checkLiveDashboard } from './doctor-live-dashboard.js';
import { checkWorkspace } from './doctor-workspace.js';
import { required } from './settings.js';
import { readWorkerOf, workerTarget } from './worker.js';
const LABELS = {
    ok: 'ok  ',
    fail: 'FAIL',
    skip: 'skip',
    warn: 'WARN',
};
const checksOf = (subject, environment, { env, files, github, connect, visit }) => {
    const host = env['TINYBIRD_HOST'];
    const trackerToken = env['TINYBIRD_TRACKER_TOKEN'];
    if (subject === 'deployer') {
        return checkDeployer({ files, github, environment });
    }
    if (subject === 'dashboard') {
        return checkDashboard({ files, github, environment });
    }
    if (subject === 'live-dashboard') {
        return checkLiveDashboard({
            repo: required(env, 'GITHUB_REPOSITORY'),
            commit: pinnedCommit(files, DASHBOARD),
            address: workerTarget(env).address,
            readWorker: readWorkerOf(env, connect),
            visit,
        });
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
