import { parse } from 'yaml';
export const parsedYaml = (source) => {
    try {
        return parse(source);
    }
    catch {
        return undefined;
    }
};
