const RELEASE_TAG = /^analytics-v\d+$/;
const COMMIT = /^[0-9a-f]{40}$/;
export const isCommit = (value) => COMMIT.test(value);
const commitOfTag = ({ tag, remoteAnswer, }) => {
    const hashByRef = new Map(remoteAnswer.split('\n').map(line => {
        const [hash = '', ref = ''] = line.split('\t');
        return [ref, hash];
    }));
    return (hashByRef.get(`refs/tags/${tag}^{}`) ?? hashByRef.get(`refs/tags/${tag}`));
};
export const resolvePin = async ({ ref, listRemoteTag, }) => {
    if (isCommit(ref))
        return ref;
    if (!RELEASE_TAG.test(ref)) {
        throw new Error(`Cannot pin to ${JSON.stringify(ref)}: give an analytics-vN tag or a full 40-character commit hash.`);
    }
    const commit = commitOfTag({
        tag: ref,
        remoteAnswer: await listRemoteTag(ref),
    });
    if (commit === undefined || !isCommit(commit)) {
        throw new Error(`web-analytics has no tag ${ref}.`);
    }
    return commit;
};
