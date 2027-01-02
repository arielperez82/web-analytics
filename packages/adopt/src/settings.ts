import { type Environment } from './cli-ports.ts';

export const required = (env: Environment, name: string): string => {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set, or is empty.`);
  }
  return value;
};
