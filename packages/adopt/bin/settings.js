import { isCommit } from './resolve-pin.js';
export const required = (env, name) => {
    const value = env[name];
    if (value === undefined || value === '') {
        throw new Error(`${name} is not set, or is empty.`);
    }
    return value;
};
export const pinnedCommit = (files) => {
    const commit = files.read('tinybird.pin')?.trim() ?? '';
    if (!isCommit(commit)) {
        throw new Error('tinybird.pin must hold one full commit hash.');
    }
    return commit;
};
