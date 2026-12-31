import { type Environment, type Files } from './cli-ports.ts';
import { isCommit } from './resolve-pin.ts';

export const required = (env: Environment, name: string): string => {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set, or is empty.`);
  }
  return value;
};

export const pinnedCommit = (files: Files): string => {
  const commit = files.read('tinybird.pin')?.trim() ?? '';
  if (!isCommit(commit)) {
    throw new Error('tinybird.pin must hold one full commit hash.');
  }
  return commit;
};
