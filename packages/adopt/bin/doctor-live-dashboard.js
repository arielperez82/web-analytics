import { fail, ok } from './check.js';
import { checkSignIn } from './doctor-sign-in.js';
import { ownerOf, settingProblems, } from './worker.js';
const describe = (owner) => {
    if (owner.kind === 'none')
        return 'No dashboard is live';
    return owner.kind === 'unmarked'
        ? 'What is live says nothing about which repo or commit it is from'
        : `${owner.repo} at ${owner.commit} is live`;
};
const checkLive = (bindings, { repo, commit }) => {
    const owner = ownerOf(bindings);
    const current = owner.kind === 'owned' && owner.repo === repo && owner.commit === commit;
    return {
        name: 'live commit',
        ...(current
            ? ok(`${describe(owner)}, as pinned.`)
            : fail(`${describe(owner)}; ${repo} pins ${commit}.`)),
    };
};
const checkSettings = (bindings) => {
    const problems = settingProblems(bindings);
    return {
        name: 'dashboard settings',
        ...(problems.length === 0
            ? ok('The Worker has the settings that signing in needs.')
            : fail(problems.join(' '))),
    };
};
export const checkLiveDashboard = async ({ repo, commit, address, readWorker, visit, }) => {
    const bindings = (await readWorker()) ?? [];
    return [
        checkLive(bindings, { repo, commit }),
        checkSettings(bindings),
        ...(await checkSignIn({ address, visit })),
    ];
};
