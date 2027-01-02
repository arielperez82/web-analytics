import { parseArgs } from 'node:util';

import { type CliResult, type Ports } from './cli-ports.ts';
import { guardDashboard } from './dashboard-guard.ts';
import { doctor } from './doctor-command.ts';
import { guard } from './guard-command.ts';
import { pin } from './pin-command.ts';

type Command = (ports: Ports) => Promise<CliResult>;

const USAGE = `Usage:
  web-analytics-adopt pin <analytics-vN | commit> [--client] [--deployer] [--dashboard]
    --client     pin the tracking client in package.json and pnpm-workspace.yaml
    --deployer   pin the Tinybird project in tinybird/ and its deploy workflow
    --dashboard  pin the dashboard in dashboard/ and its deploy workflow

  web-analytics-adopt guard <stage | promote> [--take-over-from <owner/repo | unmarked>]
    Stop a deploy that would replace another repo's workspace. Reads the pin in tinybird/,
    GITHUB_REPOSITORY, TINYBIRD_HOST and TINYBIRD_TOKEN.

  web-analytics-adopt guard dashboard [--take-over-from <owner/repo | unmarked>]
    Stop a deploy that would replace another Worker, or go live without its settings. Reads the
    pin in dashboard/, GITHUB_REPOSITORY, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN,
    DASHBOARD_WORKER and DASHBOARD_URL.

  web-analytics-adopt doctor <client | deployer | dashboard | workspace | live-dashboard> [--environment <name>]
    client      the pin, and with --environment the GitHub variables the site reads;
                with TINYBIRD_HOST and TINYBIRD_TRACKER_TOKEN set, the tracker token
    deployer    the pin and the settings the deploy reads, on that environment or on the repo
    dashboard   the same for the dashboard and its deploy
    workspace   the tokens and the live commit, with the settings guard reads
    live-dashboard
                the live commit, the settings and the sign-in, with the settings guard reads
`;

const read = (args: readonly string[]) => {
  try {
    return parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        client: { type: 'boolean', default: false },
        deployer: { type: 'boolean', default: false },
        dashboard: { type: 'boolean', default: false },
        environment: { type: 'string', default: '' },
        'take-over-from': { type: 'string', default: '' },
      },
    });
  } catch {
    return undefined;
  }
};

const commandOf = (args: readonly string[]): Command | undefined => {
  const parsed = read(args);
  if (parsed === undefined || parsed.positionals.length !== 2) return undefined;
  const [name, subject = ''] = parsed.positionals;
  const {
    client,
    deployer,
    dashboard,
    environment,
    'take-over-from': takeOverFrom,
  } = parsed.values;
  if (name === 'pin' && (client || deployer || dashboard)) {
    return ports => pin({ ref: subject, client, deployer, dashboard }, ports);
  }
  if (name === 'guard' && (subject === 'stage' || subject === 'promote')) {
    return ports => guard({ stage: subject, takeOverFrom }, ports);
  }
  if (name === 'guard' && subject === 'dashboard') {
    return ports => guardDashboard({ takeOverFrom }, ports);
  }
  const canExamine =
    subject === 'client' ||
    subject === 'workspace' ||
    subject === 'live-dashboard' ||
    ((subject === 'deployer' || subject === 'dashboard') && environment !== '');
  if (name === 'doctor' && canExamine) {
    return ports => doctor({ subject, environment }, ports);
  }
  return undefined;
};

export const runCli = async ({
  args,
  ...ports
}: Ports & { readonly args: readonly string[] }): Promise<CliResult> => {
  // Only as the first word. Anywhere else it can be a value from a workflow input, and a guard that prints help has guarded nothing.
  if (args[0] === '--help' || args[0] === '-h') {
    return { exitCode: 0, output: USAGE };
  }
  const command = commandOf(args);
  if (command === undefined) return { exitCode: 2, output: USAGE };
  try {
    return await command(ports);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { exitCode: 1, output: `${reason}\n` };
  }
};
