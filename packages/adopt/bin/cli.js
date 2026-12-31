import { parseArgs } from 'node:util';
import { pinClientBuild, pinClientDependency } from './pin-client.js';
import { resolvePin } from './resolve-pin.js';
const USAGE = `Usage:
  web-analytics-adopt pin <analytics-vN | commit> [--client] [--deployer]

  --client    pin the tracking client in package.json and pnpm-workspace.yaml
  --deployer  pin the Tinybird project in tinybird.pin
`;
const parsePin = (args) => {
    try {
        const { positionals, values } = parseArgs({
            args: [...args],
            allowPositionals: true,
            options: {
                client: { type: 'boolean', default: false },
                deployer: { type: 'boolean', default: false },
            },
        });
        const [command, ref, ...rest] = positionals;
        const valid = command === 'pin' &&
            ref !== undefined &&
            rest.length === 0 &&
            (values.client || values.deployer);
        return valid ? { ref, ...values } : undefined;
    }
    catch {
        return undefined;
    }
};
const clientChanges = ({ files, commit, }) => {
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
const pin = async ({ command, files, listRemoteTag, }) => {
    const commit = await resolvePin({ ref: command.ref, listRemoteTag });
    const changes = [
        ...(command.client ? clientChanges({ files, commit }) : []),
        ...(command.deployer
            ? [{ path: 'tinybird.pin', content: `${commit}\n` }]
            : []),
    ];
    changes.forEach(({ path, content }) => files.write(path, content));
    const paths = changes.map(({ path }) => path).join(', ');
    return { exitCode: 0, output: `Pinned to ${commit} in ${paths}.\n` };
};
export const runCli = async ({ args, ...ports }) => {
    const command = parsePin(args);
    if (command === undefined)
        return { exitCode: 2, output: USAGE };
    try {
        return await pin({ command, ...ports });
    }
    catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return { exitCode: 1, output: `${reason}\n` };
    }
};
