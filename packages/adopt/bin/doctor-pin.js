import { fail, ok } from './check.js';
import { deployWorkflowCommits } from './deploy-workflow.js';
import { isCommit } from './resolve-pin.js';
const pinFinding = ({ pin, pinFlag }, commit) => isCommit(commit)
    ? ok(`${pin} holds ${commit}.`)
    : fail(`${pin} must hold one full commit hash: run pin <analytics-vN> ${pinFlag}.`);
const checkWorkflow = (files, { commit, ...deployable }) => {
    const { pin, reusableWorkflow, workflow } = deployable;
    const used = deployWorkflowCommits(files.read(workflow) ?? '', deployable);
    const pinned = used.length > 0 && used.every(ref => ref === commit);
    return {
        name: 'deploy workflow',
        ...(pinned
            ? ok(`${workflow} runs the pinned commit.`)
            : fail(`${workflow} must call web-analytics' ${reusableWorkflow} at the commit in ${pin}.`)),
    };
};
export const checkPin = (files, deployable) => {
    const commit = files.read(deployable.pin)?.trim() ?? '';
    return {
        pin: { name: 'deploy pin', ...pinFinding(deployable, commit) },
        workflow: checkWorkflow(files, { ...deployable, commit }),
    };
};
