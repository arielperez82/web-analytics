import { type CliResult, type Files, type Ports } from './cli-ports.ts';
import { ignoreLogin, LOGIN_IGNORE } from './deploy-directory.ts';
import { pinDeployWorkflow } from './deploy-workflow.ts';
import { DASHBOARD, type Deployable, WORKSPACE } from './deployable.ts';
import { requireInstallable } from './package-manager.ts';
import { pinClientBuild, pinClientDependency } from './pin-client.ts';
import { resolvePin } from './resolve-pin.ts';

type PinTargets = {
  readonly ref: string;
  readonly client: boolean;
  readonly deployer: boolean;
  readonly dashboard: boolean;
};

type FileChange = {
  readonly path: string;
  readonly content: string;
};

const clientChanges = (files: Files, commit: string): readonly FileChange[] => {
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

const deployableChanges = (
  files: Files,
  { commit, ...deployable }: Deployable & { readonly commit: string }
): readonly FileChange[] => {
  const workflow = files.read(deployable.workflow);
  return [
    { path: deployable.pin, content: `${commit}\n` },
    ...(workflow === undefined
      ? []
      : [
          {
            path: deployable.workflow,
            content: pinDeployWorkflow(workflow, { ...deployable, commit }),
          },
        ]),
  ];
};

const deployerChanges = (
  files: Files,
  commit: string
): readonly FileChange[] => [
  ...deployableChanges(files, { ...WORKSPACE, commit }),
  { path: LOGIN_IGNORE, content: ignoreLogin(files.read(LOGIN_IGNORE) ?? '') },
];

export const pin = async (
  { ref, client, deployer, dashboard }: PinTargets,
  { files, listRemoteTag }: Pick<Ports, 'files' | 'listRemoteTag'>
): Promise<CliResult> => {
  const commit = await resolvePin({ ref, listRemoteTag });
  const changes = [
    ...(client ? clientChanges(files, commit) : []),
    ...(deployer ? deployerChanges(files, commit) : []),
    ...(dashboard ? deployableChanges(files, { ...DASHBOARD, commit }) : []),
  ];
  changes.forEach(({ path, content }) => files.write(path, content));
  const paths = changes.map(({ path }) => path).join(', ');
  return { exitCode: 0, output: `Pinned to ${commit} in ${paths}.\n` };
};
