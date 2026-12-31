import { describe, expect, it } from 'vitest';

import { guardDeploy } from './deploy-guard.ts';
import { fakeWorkspace, marker } from './fake-workspace.ts';

const PIN = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const REPO = 'someone/site';

const guard = (
  stage: 'promote' | 'stage',
  workspace: Parameters<typeof fakeWorkspace>[0],
  takeOverFrom?: string
) =>
  guardDeploy({
    stage,
    repo: REPO,
    commit: PIN,
    takeOverFrom,
    tinybird: fakeWorkspace(workspace),
  });

describe('before staging', () => {
  it('lets a repo deploy to a workspace that is empty', async () => {
    await expect(guard('stage', {})).resolves.toContain('empty');
  });

  it('lets a repo deploy again to the workspace it deployed', async () => {
    await expect(
      guard('stage', { datasources: 3, live: marker(REPO, OTHER) })
    ).resolves.toContain(REPO);
  });

  it('stops a repo from deploying over another repo', async () => {
    await expect(
      guard('stage', { datasources: 3, live: marker('other/site', PIN) })
    ).rejects.toThrow('other/site deployed this workspace');
  });

  it('stops at a workspace that holds tables but no marker, and points at the migration', async () => {
    await expect(guard('stage', { datasources: 3 })).rejects.toThrow(
      'docs/tinybird-migration.md'
    );
  });

  it('treats a deployment made by hand like one without a marker', async () => {
    await expect(
      guard('stage', { datasources: 3, live: marker('', '') })
    ).rejects.toThrow('unmarked');
  });

  it('lets a named owner be taken over', async () => {
    const live = marker('other/site', PIN);

    await expect(
      guard('stage', { datasources: 3, live }, 'other/site')
    ).resolves.toContain('other/site');
  });

  it('lets an unmarked workspace be taken over when that is what was said', async () => {
    await expect(
      guard('stage', { datasources: 3 }, 'unmarked')
    ).resolves.toContain('unmarked');
  });

  it('does not take over an owner other than the one named', async () => {
    const live = marker('third/site', PIN);

    await expect(
      guard('stage', { datasources: 3, live }, 'other/site')
    ).rejects.toThrow('third/site');
  });

  it('stops when someone else has a deployment staged', async () => {
    const workspace = {
      datasources: 3,
      live: marker(REPO, PIN),
      staged: marker('other/site', PIN),
    };

    await expect(guard('stage', workspace)).rejects.toThrow(
      'other/site has a deployment staged'
    );
  });

  it('replaces a deployment it staged itself', async () => {
    const workspace = {
      datasources: 3,
      live: marker(REPO, OTHER),
      staged: marker(REPO, OTHER),
    };

    await expect(guard('stage', workspace)).resolves.toContain(REPO);
  });

  it.each([401, 403, 500])(
    'stops when Tinybird answers %i, instead of taking it as no marker',
    async failing => {
      await expect(guard('stage', { failing })).rejects.toThrow(
        String(failing)
      );
    }
  );
});

describe('before promoting', () => {
  it('lets the pinned commit this repo staged go live', async () => {
    const workspace = {
      datasources: 3,
      live: marker(REPO, OTHER),
      staged: marker(REPO, PIN),
    };

    await expect(guard('promote', workspace)).resolves.toContain(PIN);
  });

  it('lets a first deployment go live in a workspace with nothing live yet', async () => {
    await expect(
      guard('promote', { staged: marker(REPO, PIN) })
    ).resolves.toContain(PIN);
  });

  it('stops when nothing is staged', async () => {
    await expect(
      guard('promote', { datasources: 3, live: marker(REPO, PIN) })
    ).rejects.toThrow('Nothing is staged');
  });

  it('stops when what is staged is not the pinned commit', async () => {
    const workspace = {
      datasources: 3,
      live: marker(REPO, OTHER),
      staged: marker(REPO, OTHER),
    };

    await expect(guard('promote', workspace)).rejects.toThrow('stage again');
  });

  it('stops when another repo staged it', async () => {
    const workspace = {
      datasources: 3,
      live: marker(REPO, OTHER),
      staged: marker('other/site', PIN),
    };

    await expect(guard('promote', workspace)).rejects.toThrow(
      'other/site has a deployment staged'
    );
  });

  it('stops when what is staged has no marker', async () => {
    const workspace = {
      datasources: 3,
      live: marker(REPO, OTHER),
      staged: marker('', ''),
    };

    await expect(guard('promote', workspace)).rejects.toThrow('stage again');
  });

  it('stops when another repo went live since this one staged', async () => {
    const workspace = {
      datasources: 3,
      live: marker('other/site', OTHER),
      staged: marker(REPO, PIN),
    };

    await expect(guard('promote', workspace)).rejects.toThrow(
      'other/site deployed this workspace'
    );
  });
});
