import { readFileSync } from 'node:fs';

import { playwrightImageProblems } from './playwright-image';
import { readWorkflows } from './workflows';

const problems = playwrightImageProblems({
  lockfile: readFileSync('pnpm-lock.yaml', 'utf8'),
  workflows: readWorkflows(),
});

problems.forEach(problem => console.error(problem));
console.log(
  problems.length === 0
    ? 'Playwright image check: ok'
    : `Playwright image check: ${problems.length} problem(s)`
);
process.exit(problems.length === 0 ? 0 : 1);
