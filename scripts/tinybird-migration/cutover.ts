import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { fallbackSite, missingInputs } from './cutover-inputs';
import { restamp, type Site } from './restamp';
import { argument, flag, say, tb } from './shell';
import { exportEvents, findMissing, replay, restampUntenanted } from './steps';
import { connect } from './tinybird-api';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

const usage = `usage: tsx scripts/tinybird-migration/cutover.ts <plan|finish> --host <url> --since "YYYY-MM-DD HH:MM:SS" [--sites sites.json] [--allow-cloud-host <url>] [--default-tenant <tenantId>] [--yes]

  The token is read from TINYBIRD_TOKEN. A host that is not localhost is refused unless --allow-cloud-host names it exactly.
  --default-tenant  untenanted events from a host no site claims, or with no href, are stamped with this tenant (a tenantId in sites.json).
  plan    read-only: what is stored, what a restamp would do, and (with a staged deployment) what a promote would drop.
  finish  finds the events only the live deployment has, promotes the staged deployment, replays them and restamps.
          Without --yes it stops after counting and changes nothing.`;

const sitesFrom = async (file: string): Promise<readonly Site[]> =>
  JSON.parse(await readFile(file, 'utf8')) as readonly Site[];

const main = async (): Promise<void> => {
  const command = process.argv[2];
  const host = argument('host');
  const since = argument('since');
  const token = process.env['TINYBIRD_TOKEN'];
  const problems = missingInputs({ command, host, since, token });
  if (problems.length > 0 || !host || !since || !token) {
    process.stderr.write(
      `missing or invalid: ${problems.join(', ')}\n\n${usage}\n`
    );
    process.exitCode = 2;
    return;
  }
  const allowCloudHost = argument('allow-cloud-host');
  const api = connect({
    host,
    token,
    ...(allowCloudHost === undefined ? {} : { allowCloudHost }),
  });
  const sites = await sitesFrom(
    argument('sites') ?? fileURLToPath(new URL('./sites.json', import.meta.url))
  );

  const fallback = fallbackSite({
    sites,
    tenantId: argument('default-tenant'),
  });
  const withFallback = fallback === undefined ? {} : { fallback };

  const live = await exportEvents({ api });
  const untenanted = live.filter(row => row.tenant_id === '');
  const outcomes = untenanted.map(row =>
    restamp({ sites, ...withFallback })(row)
  );
  say(`${live.length} events stored, ${untenanted.length} without a tenant`);
  say(
    `a restamp would add ${outcomes.filter(outcome => outcome.kind === 'stamped').length} copies`
  );
  const unmatched = outcomes.flatMap(outcome =>
    outcome.kind === 'unmatched' ? [outcome.host || '(no host)'] : []
  );
  say(
    `${unmatched.length} claimed by no site: ${JSON.stringify([...new Set(unmatched)])}`
  );
  const defaulted = outcomes.flatMap(outcome =>
    outcome.kind === 'stamped' && outcome.fallbackFor !== undefined
      ? [outcome.fallbackFor || '(no host)']
      : []
  );
  say(
    `${defaulted.length} go to ${fallback?.tenantId ?? 'no default tenant'} by default: ${JSON.stringify([...new Set(defaulted)])}`
  );

  const staged = await exportEvents({ api, deployment: 'staging' }).catch(
    () => undefined
  );
  if (staged === undefined) {
    say(
      'no staged deployment to compare with; stage one with: tinybird deploy --no-auto'
    );
    return;
  }
  const missing = await findMissing({ live: api, staged: api, since });
  say(
    `a promote now would drop ${missing.length} events (the staged copy holds ${staged.length} of ${live.length})`
  );

  if (command === 'plan') return;
  if (!flag('yes')) {
    say('stopping: pass --yes to promote, replay and restamp');
    return;
  }
  say('promoting the staged deployment ...');
  await tb(['deployment', 'promote'], { cwd: REPO, host, token });
  say(
    `replayed ${await replay({ api, rows: missing })} events that only the old deployment held`
  );
  say(
    `restamp: ${JSON.stringify(await restampUntenanted({ api, sites, ...withFallback }))}`
  );
};

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`
  );
  process.exitCode = 2;
});
