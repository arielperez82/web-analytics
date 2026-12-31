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

  it('stops when someone staged a deployment by hand, because staging would delete it', async () => {
    const workspace = {
      datasources: 3,
      live: marker(REPO, OTHER),
      staged: marker('', ''),
    };

    await expect(guard('stage', workspace)).rejects.toThrow('staged by hand');
  });

  it('stops at a deployment staged by hand in an empty workspace too', async () => {
    await expect(guard('stage', { staged: marker('', '') })).rejects.toThrow(
      'staged by hand'
    );
  });

  it('stops at a deployment staged by hand even when taking over an unmarked workspace, whose migration it may be', async () => {
    const workspace = { datasources: 3, staged: marker('', '') };

    await expect(guard('stage', workspace, 'unmarked')).rejects.toThrow(
      'staged by hand'
    );
  });

  it('does not take an owner being named as leave to take over what is unmarked', async () => {
    await expect(
      guard('stage', { datasources: 3 }, 'other/site')
    ).rejects.toThrow('is unmarked');
    await expect(
      guard('stage', { staged: marker('', '') }, 'other/site')
    ).rejects.toThrow('staged by hand');
  });

  it('does not replace what a repo other than the one named has staged', async () => {
    const workspace = { staged: marker('third/site', PIN) };

    await expect(guard('stage', workspace, 'other/site')).rejects.toThrow(
      'third/site has a deployment staged'
    );
  });

  it.each([
    { status: 403, body: { error: 'Invalid token' } },
    { status: 500, body: {} },
    { status: 400, body: { error: 'Something else' } },
    { status: 200, body: { data: [] } },
    { status: 200, body: { data: [{ repo: 'someone/site' }] } },
  ])('stops when it cannot tell what is staged: %j', async stagedAnswer => {
    await expect(guard('stage', { stagedAnswer })).rejects.toThrow(
      'Tinybird answered'
    );
  });

  it('stops when the live marker is empty, instead of taking it as an empty workspace', async () => {
    const liveAnswer = { status: 200, body: { data: [] } };

    await expect(guard('stage', { liveAnswer })).rejects.toThrow(
      'cannot be read'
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

describe('the name of the workspace', () => {
  it('is in what it allows, so a person can tell it is the right one', async () => {
    await expect(guard('stage', { name: 'site_analytics' })).resolves.toContain(
      'site_analytics'
    );
  });

  it('is in what it refuses too', async () => {
    await expect(
      guard('stage', { name: 'site_analytics', datasources: 3 })
    ).rejects.toThrow('site_analytics');
  });

  it.each([
    { status: 403, body: {} },
    { status: 200, body: {} },
  ])('stops when it cannot be read: %j', async nameAnswer => {
    await expect(guard('stage', { nameAnswer })).rejects.toThrow(
      'Tinybird answered'
    );
  });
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

    await expect(guard('promote', workspace)).rejects.toThrow('staged by hand');
  });

  it.each([
    [marker('other/site', PIN), 'stage again'],
    [marker('', ''), 'staged by hand'],
  ])(
    'never promotes what another repo or a person staged, even when taking over: %j',
    async (staged, reason) => {
      const takeOverFrom = staged.repo === '' ? 'unmarked' : staged.repo;

      await expect(guard('promote', { staged }, takeOverFrom)).rejects.toThrow(
        reason
      );
    }
  );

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
