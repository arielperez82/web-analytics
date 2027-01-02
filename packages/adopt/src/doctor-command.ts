import { type Check } from './check.ts';
import { type CliResult, type Ports } from './cli-ports.ts';
import { DASHBOARD, pinnedCommit, WORKSPACE } from './deployable.ts';
import { checkClient } from './doctor-client.ts';
import { checkDashboard } from './doctor-dashboard.ts';
import { checkDeployer } from './doctor-deployer.ts';
import { checkLiveDashboard } from './doctor-live-dashboard.ts';
import { checkWorkspace } from './doctor-workspace.ts';
import { required } from './settings.ts';
import { readWorkerOf, workerTarget } from './worker.ts';

export type DoctorSubject =
  'client' | 'dashboard' | 'deployer' | 'live-dashboard' | 'workspace';

const LABELS = {
  ok: 'ok  ',
  fail: 'FAIL',
  skip: 'skip',
  warn: 'WARN',
} as const;

const checksOf = (
  subject: DoctorSubject,
  environment: string,
  { env, files, github, connect, visit }: Ports
): Promise<readonly Check[]> => {
  const host = env['TINYBIRD_HOST'];
  const trackerToken = env['TINYBIRD_TRACKER_TOKEN'];
  if (subject === 'deployer') {
    return checkDeployer({ files, github, environment });
  }
  if (subject === 'dashboard') {
    return checkDashboard({ files, github, environment });
  }
  if (subject === 'live-dashboard') {
    return checkLiveDashboard({
      repo: required(env, 'GITHUB_REPOSITORY'),
      commit: pinnedCommit(files, DASHBOARD),
      address: workerTarget(env).address,
      readWorker: readWorkerOf(env, connect),
      visit,
    });
  }
  if (subject === 'workspace') {
    return checkWorkspace({
      repo: required(env, 'GITHUB_REPOSITORY'),
      commit: pinnedCommit(files, WORKSPACE),
      tinybird: connect({
        host: required(env, 'TINYBIRD_HOST'),
        token: required(env, 'TINYBIRD_TOKEN'),
      }),
    });
  }
  return checkClient({
    files,
    github,
    environment,
    ...(host && trackerToken
      ? { tracker: connect({ host, token: trackerToken }) }
      : {}),
  });
};

export const doctor = async (
  {
    subject,
    environment,
  }: { readonly subject: DoctorSubject; readonly environment: string },
  ports: Ports
): Promise<CliResult> => {
  const checks = await checksOf(subject, environment, ports);
  const lines = checks.map(
    ({ name, status, detail }) => `${LABELS[status]}  ${name}: ${detail}\n`
  );
  return {
    exitCode: checks.some(({ status }) => status === 'fail') ? 1 : 0,
    output: lines.join(''),
  };
};
