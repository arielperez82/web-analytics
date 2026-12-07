import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const WORKFLOWS_DIR = '.github/workflows';

export const readWorkflows = (): Readonly<Record<string, string>> =>
  Object.fromEntries(
    readdirSync(WORKFLOWS_DIR)
      .filter(file => file.endsWith('.yml'))
      .map(file => [file, readFileSync(join(WORKFLOWS_DIR, file), 'utf8')])
  );
