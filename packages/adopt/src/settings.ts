import { type Environment, type Files } from './cli-ports.ts';
import { DEPLOY_PIN } from './deploy-directory.ts';
import { isCommit } from './resolve-pin.ts';

export const required = (env: Environment, name: string): string => {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set, or is empty.`);
  }
  return value;
};

export const pinnedCommit = (files: Files): string => {
  const commit = files.read(DEPLOY_PIN)?.trim() ?? '';
  if (!isCommit(commit)) {
    throw new Error(`${DEPLOY_PIN} must hold one full commit hash.`);
  }
  return commit;
};
