import { parseArgs } from 'node:util';

import { type CliResult, type Ports } from './cli-ports.ts';
import { guard } from './guard-command.ts';
import { pin } from './pin-command.ts';

type Command = (ports: Ports) => Promise<CliResult>;

const USAGE = `Usage:
  web-analytics-adopt pin <analytics-vN | commit> [--client] [--deployer]
    --client    pin the tracking client in package.json and pnpm-workspace.yaml
    --deployer  pin the Tinybird project in tinybird.pin

  web-analytics-adopt guard <stage | promote> [--take-over-from <owner/repo | unmarked>]
    Stop a deploy that would replace another repo's workspace. Reads tinybird.pin,
    GITHUB_REPOSITORY, TINYBIRD_HOST and TINYBIRD_TOKEN.
`;

const read = (args: readonly string[]) => {
  try {
    return parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        client: { type: 'boolean', default: false },
        deployer: { type: 'boolean', default: false },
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
  const { client, deployer, 'take-over-from': takeOverFrom } = parsed.values;
  if (name === 'pin' && (client || deployer)) {
    return ports => pin({ ref: subject, client, deployer }, ports);
  }
  if (name === 'guard' && (subject === 'stage' || subject === 'promote')) {
    return ports => guard({ stage: subject, takeOverFrom }, ports);
  }
  return undefined;
};

export const runCli = async ({
  args,
  ...ports
}: Ports & { readonly args: readonly string[] }): Promise<CliResult> => {
  const command = commandOf(args);
  if (command === undefined) return { exitCode: 2, output: USAGE };
  try {
    return await command(ports);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { exitCode: 1, output: `${reason}\n` };
  }
};
