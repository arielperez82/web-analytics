import { tinybirdLocalImageProblems } from './tinybird-local-image';
import { readWorkflows } from './workflows';

const problems = tinybirdLocalImageProblems(readWorkflows());

problems.forEach(problem => console.error(problem));
console.log(
  problems.length === 0
    ? 'Tinybird Local image check: ok'
    : `Tinybird Local image check: ${problems.length} problem(s)`
);
process.exit(problems.length === 0 ? 0 : 1);
