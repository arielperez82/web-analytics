import { isCommit } from './resolve-pin.js';
export const WORKSPACE = {
    pin: 'tinybird/web-analytics.pin',
    pinFlag: '--deployer',
    workflow: '.github/workflows/deploy-tinybird.yml',
    reusableWorkflow: 'deploy-workspace.yml',
    settings: {
        token: 'TINYBIRD_TOKEN',
        tokenIs: 'admin token',
        variables: { 'deploy host': 'TINYBIRD_HOST' },
    },
};
export const DASHBOARD = {
    pin: 'dashboard/web-analytics.pin',
    pinFlag: '--dashboard',
    workflow: '.github/workflows/deploy-dashboard.yml',
    reusableWorkflow: 'deploy-dashboard.yml',
    settings: {
        token: 'CLOUDFLARE_API_TOKEN',
        tokenIs: 'Cloudflare token',
        variables: {
            'Cloudflare account': 'CLOUDFLARE_ACCOUNT_ID',
            'Worker name': 'DASHBOARD_WORKER',
            'dashboard address': 'DASHBOARD_URL',
        },
    },
};
export const pinnedCommit = (files, { pin }) => {
    const commit = files.read(pin)?.trim() ?? '';
    if (!isCommit(commit)) {
        throw new Error(`${pin} must hold one full commit hash.`);
    }
    return commit;
};
