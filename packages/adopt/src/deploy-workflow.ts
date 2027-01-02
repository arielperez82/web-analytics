import { type Deployable } from './deployable.ts';

const REFERENCE =
  /(arielperez82\/web-analytics\/\.github\/workflows\/)([\w.-]+)@([^\s'"]+)/g;

export const deployWorkflowCommits = (
  workflow: string,
  { reusableWorkflow }: Deployable
): readonly string[] =>
  [...workflow.matchAll(REFERENCE)].flatMap(([, , name, ref]) =>
    name === reusableWorkflow && ref !== undefined ? [ref] : []
  );

export const pinDeployWorkflow = (
  workflow: string,
  { commit, reusableWorkflow }: Deployable & { readonly commit: string }
): string =>
  workflow.replaceAll(REFERENCE, (found: string, repo: string, name: string) =>
    name === reusableWorkflow ? `${repo}${name}@${commit}` : found
  );
