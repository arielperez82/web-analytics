import { type CliResult, type Files, type Ports } from './cli-ports.ts';
import { DEPLOY_PIN, ignoreLogin, LOGIN_IGNORE } from './deploy-directory.ts';
import { DEPLOY_WORKFLOW, pinDeployWorkflow } from './deploy-workflow.ts';
import { requireInstallable } from './package-manager.ts';
import { pinClientBuild, pinClientDependency } from './pin-client.ts';
import { resolvePin } from './resolve-pin.ts';

type PinTargets = {
  readonly ref: string;
  readonly client: boolean;
  readonly deployer: boolean;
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

const deployerChanges = (
  files: Files,
  commit: string
): readonly FileChange[] => {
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

export const pin = async (
  { ref, client, deployer }: PinTargets,
  { files, listRemoteTag }: Pick<Ports, 'files' | 'listRemoteTag'>
): Promise<CliResult> => {
  const commit = await resolvePin({ ref, listRemoteTag });
  const changes = [
    ...(client ? clientChanges(files, commit) : []),
    ...(deployer ? deployerChanges(files, commit) : []),
  ];
  changes.forEach(({ path, content }) => files.write(path, content));
  const paths = changes.map(({ path }) => path).join(', ');
  return { exitCode: 0, output: `Pinned to ${commit} in ${paths}.\n` };
};
