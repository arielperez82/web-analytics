import { pinClientBuild, pinClientDependency } from './pin-client.js';
import { resolvePin } from './resolve-pin.js';
const clientChanges = (files, commit) => {
    const manifest = files.read('package.json');
    if (manifest === undefined) {
        throw new Error('No package.json here: run this from the site repo root.');
    }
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
export const pin = async ({ ref, client, deployer }, { files, listRemoteTag }) => {
    const commit = await resolvePin({ ref, listRemoteTag });
    const changes = [
        ...(client ? clientChanges(files, commit) : []),
        ...(deployer ? [{ path: 'tinybird.pin', content: `${commit}\n` }] : []),
    ];
    changes.forEach(({ path, content }) => files.write(path, content));
    const paths = changes.map(({ path }) => path).join(', ');
    return { exitCode: 0, output: `Pinned to ${commit} in ${paths}.\n` };
};
