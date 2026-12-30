import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { identityKey, missingFrom, rowKey } from './delta';
import { type OldEvent, restamp, type Site } from './restamp';
import { argument, run, say, tb } from './shell';
import { exportEvents, findMissing, replay, restampUntenanted } from './steps';
import { connect } from './tinybird-api';
import { startTrickle } from './trickle';

const REPO = fileURLToPath(new URL('../..', import.meta.url));
const OLD_PROJECT_REV = '78941923e27f9de6c0778926137d4e84ded4222d';

const SITES: readonly Site[] = [
  {
    tenantId: 'the-adaptive-alchemist',
    domain: 'adaptivealchemist.com',
    hosts: ['www.adaptivealchemist.com', 'adaptivealchemist.com'],
  },
  {
    tenantId: 'ariel-perez-io',
    domain: 'arielperez.io',
    hosts: ['www.arielperez.io', 'arielperez.io'],
  },
];

const freePort = (): Promise<number> =>
  new Promise(resolve => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        resolve(typeof address === 'object' && address ? address.port : 0)
      );
    });
  });

const sleep = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms));

const startLocal = async () => {
  const port = await freePort();
  const name = `tb-rehearsal-${process.pid}`;
  const image = (
    await run(join(REPO, 'scripts/ci/tinybird-local-image.sh'))
  ).stdout.trim();
  await run('docker', [
    'run',
    '-d',
    '--name',
    name,
    '-p',
    `${port}:7181`,
    image,
  ]);
  const host = `http://localhost:${port}`;
  const ready = async (attempt: number): Promise<void> => {
    const up = await fetch(`${host}/tokens`).then(
      response => response.ok,
      () => false
    );
    if (up) return;
    if (attempt > 90) throw new Error('Tinybird Local did not come up');
    await sleep(2000);
    return ready(attempt + 1);
  };
  await ready(0);
  const tokens = (await (await fetch(`${host}/tokens`)).json()) as {
    readonly workspace_admin_token: string;
  };
  const apiReady = async (attempt: number): Promise<void> => {
    const answered = await fetch(`${host}/v0/datasources`, {
      headers: { Authorization: `Bearer ${tokens.workspace_admin_token}` },
    }).then(
      async response =>
        response.ok &&
        Array.isArray(
          ((await response.json()) as { datasources?: unknown }).datasources
        ),
      () => false
    );
    if (answered) return;
    if (attempt > 90) throw new Error('Tinybird Local API did not come up');
    await sleep(2000);
    return apiReady(attempt + 1);
  };
  await apiReady(0);
  return {
    host,
    token: tokens.workspace_admin_token,
    stop: () => run('docker', ['rm', '-f', name]),
    name,
  };
};

const seedRows = async (
  file: string | undefined
): Promise<readonly OldEvent[]> => {
  const text = file
    ? await readFile(file, 'utf8')
    : (
        await run(
          'git',
          [
            'show',
            `${OLD_PROJECT_REV}:tinybird/fixtures/analytics_events.ndjson`,
          ],
          { cwd: REPO, maxBuffer: 256 * 1024 * 1024 }
        )
      ).stdout;
  return text
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as OldEvent);
};

const check = (label: string, ok: boolean, detail: string): boolean => {
  say(`${ok ? 'PASS' : 'FAIL'}  ${label}: ${detail}`);
  return ok;
};

const main = async (): Promise<void> => {
  const keep = process.argv.includes('--keep');
  const perSecond = Number(argument('rate') ?? '20');
  const seed = await seedRows(argument('seed'));
  say(`seed: ${seed.length} old-shaped events, trickle: ${perSecond}/s`);

  const local = await startLocal();
  say(`throwaway Tinybird Local at ${local.host} (${local.name})`);
  try {
    const api = connect({ host: local.host, token: local.token });

    const oldDir = await mkdtemp(join(tmpdir(), 'old-tinybird-'));
    await run(
      'sh',
      ['-c', `git archive ${OLD_PROJECT_REV} tinybird | tar -x -C "${oldDir}"`],
      { cwd: REPO }
    );
    say(`deploying the old project (${OLD_PROJECT_REV.slice(0, 7)}) ...`);
    await tb(['deploy'], {
      cwd: join(oldDir, 'tinybird'),
      host: local.host,
      token: local.token,
    });

    const seeded = await api.ingest({
      datasource: 'analytics_events',
      rows: seed,
    });
    if (seeded.status >= 300 || /"quarantined_rows":[1-9]/.test(seeded.body)) {
      throw new Error(
        `seeding was not clean: ${seeded.status} ${seeded.body.slice(0, 200)}`
      );
    }
    say(`seeded ${seed.length} rows`);

    const trackerToken = (await (
      await fetch(`${local.host}/v0/tokens/tracker`, {
        headers: { Authorization: `Bearer ${local.token}` },
      })
    ).json()) as { readonly token: string };
    const trickle = startTrickle({
      host: local.host,
      token: trackerToken.token,
      perSecond,
    });

    const since = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    say(
      'staging the new project without promoting (traffic keeps arriving) ...'
    );
    await run('pnpm', ['exec', 'tinybird', 'deploy', '--no-auto'], {
      cwd: join(REPO, 'apps/tinybird'),
      env: {
        ...process.env,
        TINYBIRD_HOST: local.host,
        TINYBIRD_TOKEN: local.token,
      },
      maxBuffer: 64 * 1024 * 1024,
    });

    say('finding the events the promote would drop, then promoting ...');
    const snapshotAt = Date.now();
    const missing = await findMissing({ live: api, staged: api, since });
    await tb(['deployment', 'promote'], {
      cwd: REPO,
      host: local.host,
      token: local.token,
    });
    const promotedAt = Date.now();
    say(`promoted; ${missing.length} events were only in the old deployment`);

    const replayed = await replay({ api, rows: missing });
    trickle.useLanding();
    say(
      `replayed ${replayed} events directly into analytics_events; the stand-in sites now send to the landing`
    );
    await sleep(5000);
    const sent = await trickle.stop();

    const report = await restampUntenanted({ api, sites: SITES });
    say(`restamp: ${JSON.stringify(report)}`);

    const stored = await exportEvents({ api });
    const storedKeys = stored.map(rowKey);
    const storedIdentities = new Set(
      stored.filter(row => row.tenant_id !== '').map(identityKey)
    );
    const sessions = new Set(stored.map(row => row.session_id));
    const rejected = await api.sql<{ readonly n: string }>({
      query: 'SELECT count() n FROM analytics_events_rejected',
    });

    const seedMissing = missingFrom({
      live: seed.map(row => ({ ...row, key: rowKey(row) })),
      keptKeys: storedKeys,
    });
    const expectedCopies = seed.filter(
      row => restamp({ sites: SITES })(row).kind === 'stamped'
    );
    const copiesMissing = expectedCopies.filter(
      row => !storedIdentities.has(identityKey(row))
    );
    const oldAcked = sent.filter(
      event => event.path === 'old' && event.status < 300
    );
    const oldRefused = sent.filter(
      event => event.path === 'old' && event.status >= 300
    );
    const landingAcked = sent.filter(
      event => event.path === 'landing' && event.status < 300
    );
    const oldLost = oldAcked.filter(event => !sessions.has(event.id));
    const coveredLost = oldLost.filter(event => event.ackedAt < snapshotAt);
    const windowLost = oldLost.filter(event => event.ackedAt >= snapshotAt);
    const landingLost = landingAcked.filter(event => !sessions.has(event.id));

    const results = [
      check(
        'every seeded event is still stored, unchanged',
        seedMissing.length === 0,
        `${seedMissing.length} missing of ${seed.length}`
      ),
      check(
        'every untenanted seeded event a site claims has a restamped copy',
        copiesMissing.length === 0,
        `${copiesMissing.length} missing of ${expectedCopies.length}`
      ),
      check(
        'every event the old endpoint accepted before the final snapshot survived the promote',
        coveredLost.length === 0,
        `${coveredLost.length} lost of ${oldAcked.filter(event => event.ackedAt < snapshotAt).length} accepted`
      ),
      check(
        'every event sent to the landing after the promote is stored',
        landingLost.length === 0,
        `${landingLost.length} lost of ${landingAcked.length} accepted`
      ),
      check(
        'nothing replayed or sent was rejected as untrusted',
        Number(rejected[0]?.n ?? '0') === 0,
        `${rejected[0]?.n ?? '?'} rejected`
      ),
    ];
    say(
      `window: ${windowLost.length} events accepted by the old endpoint in the ${((promotedAt - snapshotAt) / 1000).toFixed(1)}s between the final snapshot and the promote returning (plus the seconds after it) are in no deployment`
    );
    say(
      `old endpoint refused ${oldRefused.length} sends after the promote (the sites cannot send until they ship the new client)`
    );
    process.exitCode = results.every(Boolean) ? 0 : 1;
  } finally {
    if (keep)
      say(`kept ${local.name}; remove with: docker rm -f ${local.name}`);
    else await local.stop();
  }
};

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.stack : String(error)}\n`
  );
  process.exitCode = 2;
});
