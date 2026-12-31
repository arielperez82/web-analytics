import { DEPLOY_PIN } from './deploy-directory.js';
import { isCommit } from './resolve-pin.js';
export const required = (env, name) => {
    const value = env[name];
    if (value === undefined || value === '') {
        throw new Error(`${name} is not set, or is empty.`);
    }
    return value;
};
export const pinnedCommit = (files) => {
    const commit = files.read(DEPLOY_PIN)?.trim() ?? '';
    if (!isCommit(commit)) {
        throw new Error(`${DEPLOY_PIN} must hold one full commit hash.`);
    }
    return commit;
};
