import { fail, isRecord, ok, skip } from './check.js';
import { listOf, liveDeployment, workspaceName, } from './workspace.js';
const sendsEventsOnly = (scopes) => {
    const [scope, ...others] = Array.isArray(scopes) ? scopes : [];
    return (others.length === 0 &&
        isRecord(scope) &&
        scope['type'] === 'DATASOURCES:APPEND' &&
        scope['resource'] === 'analytics_events_landing');
};
const checkTokens = async (tinybird) => {
    const { status, body } = await tinybird({ path: '/v0/tokens/' });
    if (status !== 200) {
        return [
            {
                name: 'deploy token scope',
                ...fail(`The workspace answered ${String(status)}: a deploy needs an admin token of this workspace.`),
            },
            { name: 'tracker scope', ...skip('Only an admin token can read it.') },
        ];
    }
    const tracker = listOf(body, 'tokens').find(token => isRecord(token) && token['name'] === 'tracker');
    const scoped = isRecord(tracker) && sendsEventsOnly(tracker['scopes']);
    return [
        { name: 'deploy token scope', ...ok('It is an admin token.') },
        {
            name: 'tracker scope',
            ...(scoped
                ? ok('The tracker token can only send events to the landing.')
                : fail('There is no token named tracker that can only send events to analytics_events_landing.')),
        },
    ];
};
const describe = (live) => {
    if (live.kind === 'none')
        return 'Nothing is live';
    return live.kind === 'unmarked'
        ? 'What is live says nothing about which repo or commit it is from'
        : `${live.repo} at ${live.commit} is live`;
};
const checkLive = async ({ repo, commit, tinybird, }) => {
    const live = await liveDeployment(tinybird);
    const current = live.kind === 'owned' && live.repo === repo && live.commit === commit;
    return {
        name: 'live commit',
        ...(current
            ? ok(`${describe(live)}, as pinned.`)
            : fail(`${describe(live)}; ${repo} pins ${commit}.`)),
    };
};
const checkName = async (tinybird) => ({
    name: 'workspace',
    ...ok(`The token belongs to ${JSON.stringify(await workspaceName(tinybird))}.`),
});
export const checkWorkspace = async (inputs) => [
    await checkName(inputs.tinybird),
    ...(await checkTokens(inputs.tinybird)),
    await checkLive(inputs),
];
