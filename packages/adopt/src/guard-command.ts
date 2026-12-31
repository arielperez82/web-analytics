import {
  type CliResult,
  type Environment,
  type Files,
  type Ports,
} from './cli-ports.ts';
import { type DeployStage, guardDeploy } from './deploy-guard.ts';
import { isCommit } from './resolve-pin.ts';

const required = (env: Environment, name: string): string => {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set, or is empty.`);
  }
  return value;
};

const pinnedCommit = (files: Files): string => {
  const commit = files.read('tinybird.pin')?.trim() ?? '';
  if (!isCommit(commit)) {
    throw new Error('tinybird.pin must hold one full commit hash.');
  }
  return commit;
};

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
    commit: pinnedCommit(files),
    ...(takeOverFrom === '' ? {} : { takeOverFrom }),
    tinybird: connect({
      host: required(env, 'TINYBIRD_HOST'),
      token: required(env, 'TINYBIRD_TOKEN'),
    }),
  });
  return { exitCode: 0, output: `${output}\n` };
};
