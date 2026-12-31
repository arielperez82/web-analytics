import { guardDeploy } from './deploy-guard.js';
import { isCommit } from './resolve-pin.js';
const required = (env, name) => {
    const value = env[name];
    if (value === undefined || value === '') {
        throw new Error(`${name} is not set, or is empty.`);
    }
    return value;
};
const pinnedCommit = (files) => {
    const commit = files.read('tinybird.pin')?.trim() ?? '';
    if (!isCommit(commit)) {
        throw new Error('tinybird.pin must hold one full commit hash.');
    }
    return commit;
};
export const guard = async ({ stage, takeOverFrom, }, { env, files, connect }) => {
    const output = await guardDeploy({
        stage,
        repo: required(env, 'GITHUB_REPOSITORY'),
        commit: pinnedCommit(files),
        ...(takeOverFrom === '' ? {} : { takeOverFrom }),
        tinybird: connect({
            host: required(env, 'TINYBIRD_HOST'),
            token: required(env, 'TINYBIRD_TOKEN'),
        }),
    });
    return { exitCode: 0, output: `${output}\n` };
};
