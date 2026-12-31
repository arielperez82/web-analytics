import { parse } from 'yaml';

export const parsedYaml = (source: string): unknown => {
  try {
    return parse(source) as unknown;
  } catch {
    return undefined;
  }
};
