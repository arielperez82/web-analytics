export const DEPLOY_WORKFLOW = '.github/workflows/deploy-tinybird.yml';

const REFERENCE =
  /(arielperez82\/web-analytics\/\.github\/workflows\/deploy-workspace\.yml@)([^\s'"]+)/g;

export const deployWorkflowCommits = (workflow: string): readonly string[] =>
  [...workflow.matchAll(REFERENCE)].flatMap(([, , ref]) => ref ?? []);

export const pinDeployWorkflow = (workflow: string, commit: string): string =>
  workflow.replaceAll(REFERENCE, `$1${commit}`);
