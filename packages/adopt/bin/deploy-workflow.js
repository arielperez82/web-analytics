const REFERENCE = /(arielperez82\/web-analytics\/\.github\/workflows\/)([\w.-]+)@([^\s'"]+)/g;
export const deployWorkflowCommits = (workflow, { reusableWorkflow }) => [...workflow.matchAll(REFERENCE)].flatMap(([, , name, ref]) => name === reusableWorkflow && ref !== undefined ? [ref] : []);
export const pinDeployWorkflow = (workflow, { commit, reusableWorkflow }) => workflow.replaceAll(REFERENCE, (found, repo, name) => name === reusableWorkflow ? `${repo}${name}@${commit}` : found);
