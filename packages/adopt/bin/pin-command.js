import { DEPLOY_PIN, ignoreLogin, LOGIN_IGNORE } from './deploy-directory.js';
import { DEPLOY_WORKFLOW, pinDeployWorkflow } from './deploy-workflow.js';
import { requireInstallable } from './package-manager.js';
import { pinClientBuild, pinClientDependency } from './pin-client.js';
import { resolvePin } from './resolve-pin.js';
const clientChanges = (files, commit) => {
    const manifest = files.read('package.json');
    if (manifest === undefined) {
        throw new Error('No package.json here: run this from the site repo root.');
    }
    requireInstallable(manifest);
    return [
        {
            path: 'package.json',
            content: pinClientDependency({ source: manifest, commit }),
        },
        {
            path: 'pnpm-workspace.yaml',
            content: pinClientBuild({
                source: files.read('pnpm-workspace.yaml') ?? '',
                commit,
            }),
        },
    ];
};
const deployerChanges = (files, commit) => {
    const workflow = files.read(DEPLOY_WORKFLOW);
    return [
        { path: DEPLOY_PIN, content: `${commit}\n` },
        {
            path: LOGIN_IGNORE,
            content: ignoreLogin(files.read(LOGIN_IGNORE) ?? ''),
        },
        ...(workflow === undefined
            ? []
            : [
                {
                    path: DEPLOY_WORKFLOW,
                    content: pinDeployWorkflow(workflow, commit),
                },
            ]),
    ];
};
export const pin = async ({ ref, client, deployer }, { files, listRemoteTag }) => {
    const commit = await resolvePin({ ref, listRemoteTag });
    const changes = [
        ...(client ? clientChanges(files, commit) : []),
        ...(deployer ? deployerChanges(files, commit) : []),
    ];
    changes.forEach(({ path, content }) => files.write(path, content));
    const paths = changes.map(({ path }) => path).join(', ');
    return { exitCode: 0, output: `Pinned to ${commit} in ${paths}.\n` };
};
