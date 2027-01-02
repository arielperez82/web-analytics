import { type Check, fail, ok } from './check.ts';
import { type Files } from './cli-ports.ts';
import { deployWorkflowCommits } from './deploy-workflow.ts';
import { type Deployable } from './deployable.ts';
import { isCommit } from './resolve-pin.ts';

const pinFinding = (
  { pin, pinFlag }: Deployable,
  commit: string
): Omit<Check, 'name'> =>
  isCommit(commit)
    ? ok(`${pin} holds ${commit}.`)
    : fail(
        `${pin} must hold one full commit hash: run pin <analytics-vN> ${pinFlag}.`
      );

const checkWorkflow = (
  files: Files,
  { commit, ...deployable }: Deployable & { readonly commit: string }
): Check => {
  const { pin, reusableWorkflow, workflow } = deployable;
  const used = deployWorkflowCommits(files.read(workflow) ?? '', deployable);
  const pinned = used.length > 0 && used.every(ref => ref === commit);
  return {
    name: 'deploy workflow',
    ...(pinned
      ? ok(`${workflow} runs the pinned commit.`)
      : fail(
          `${workflow} must call web-analytics' ${reusableWorkflow} at the commit in ${pin}.`
        )),
  };
};

export const checkPin = (
  files: Files,
  deployable: Deployable
): { readonly pin: Check; readonly workflow: Check } => {
  const commit = files.read(deployable.pin)?.trim() ?? '';
  return {
    pin: { name: 'deploy pin', ...pinFinding(deployable, commit) },
    workflow: checkWorkflow(files, { ...deployable, commit }),
  };
};
