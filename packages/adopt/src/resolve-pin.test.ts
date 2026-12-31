import { describe, expect, it } from 'vitest';

import { type ListRemoteTag, resolvePin } from './resolve-pin.ts';

const COMMIT = 'a'.repeat(40);
const TAG_OBJECT = 'b'.repeat(40);

const remoteWith =
  (output: string): ListRemoteTag =>
  () =>
    Promise.resolve(output);

const unreachable: ListRemoteTag = () =>
  Promise.reject(new Error('the remote must not be asked'));

describe('resolvePin', () => {
  it('resolves a lightweight tag to the commit it names', async () => {
    const listRemoteTag = remoteWith(`${COMMIT}\trefs/tags/analytics-v3\n`);

    await expect(
      resolvePin({ ref: 'analytics-v3', listRemoteTag })
    ).resolves.toBe(COMMIT);
  });

  it('resolves an annotated tag to its commit, not to the tag object', async () => {
    const listRemoteTag = remoteWith(
      `${TAG_OBJECT}\trefs/tags/analytics-v3\n${COMMIT}\trefs/tags/analytics-v3^{}\n`
    );

    await expect(
      resolvePin({ ref: 'analytics-v3', listRemoteTag })
    ).resolves.toBe(COMMIT);
  });

  it('takes a full commit hash as it is, without asking the remote', async () => {
    await expect(
      resolvePin({ ref: COMMIT, listRemoteTag: unreachable })
    ).resolves.toBe(COMMIT);
  });

  it('refuses a tag the remote does not have', async () => {
    await expect(
      resolvePin({ ref: 'analytics-v9', listRemoteTag: remoteWith('') })
    ).rejects.toThrow('no tag analytics-v9');
  });

  it('ignores a longer tag that only starts with the one asked for', async () => {
    const listRemoteTag = remoteWith(`${COMMIT}\trefs/tags/analytics-v30\n`);

    await expect(
      resolvePin({ ref: 'analytics-v3', listRemoteTag })
    ).rejects.toThrow('no tag analytics-v3');
  });

  it('refuses a remote answer that is not a full commit hash', async () => {
    const listRemoteTag = remoteWith('abc123\trefs/tags/analytics-v3\n');

    await expect(
      resolvePin({ ref: 'analytics-v3', listRemoteTag })
    ).rejects.toThrow('no tag analytics-v3');
  });

  it.each([
    'main',
    '',
    ' ',
    'analytics-v',
    'analytics-v3 ',
    '--upload-pack=x',
    'a'.repeat(39),
    'A'.repeat(40),
  ])(
    'refuses %j, which is neither an analytics-vN tag nor a full commit hash',
    async ref => {
      await expect(
        resolvePin({ ref, listRemoteTag: unreachable })
      ).rejects.toThrow(
        'an analytics-vN tag or a full 40-character commit hash'
      );
    }
  );
});
