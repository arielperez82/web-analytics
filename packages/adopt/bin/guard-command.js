import { guardDeploy } from './deploy-guard.js';
import { pinnedCommit, WORKSPACE } from './deployable.js';
import { required } from './settings.js';
export const guard = async ({ stage, takeOverFrom, }, { env, files, connect }) => {
    const output = await guardDeploy({
        stage,
        repo: required(env, 'GITHUB_REPOSITORY'),
        commit: pinnedCommit(files, WORKSPACE),
        ...(takeOverFrom === '' ? {} : { takeOverFrom }),
        tinybird: connect({
            host: required(env, 'TINYBIRD_HOST'),
            token: required(env, 'TINYBIRD_TOKEN'),
        }),
    });
    return { exitCode: 0, output: `${output}\n` };
};
