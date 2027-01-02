import { type CliResult, type Ports } from './cli-ports.ts';
import { type DeployStage, guardDeploy } from './deploy-guard.ts';
import { pinnedCommit, WORKSPACE } from './deployable.ts';
import { required } from './settings.ts';

export const guard = async (
  {
    stage,
    takeOverFrom,
  }: { readonly stage: DeployStage; readonly takeOverFrom: string },
  { env, files, connect }: Pick<Ports, 'connect' | 'env' | 'files'>
): Promise<CliResult> => {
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
