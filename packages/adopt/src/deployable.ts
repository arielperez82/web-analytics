import { type Files } from './cli-ports.ts';
import { isCommit } from './resolve-pin.ts';

// What GitHub holds for a deploy. The variables are listed by the name of the check that looks for each.
export type DeploySettings = {
  readonly token: string;
  readonly tokenIs: string;
  readonly variables: Readonly<Record<string, string>>;
};

// Something a repo deploys from web-analytics at a commit of its own choosing.
export type Deployable = {
  readonly pin: string;
  readonly pinFlag: string;
  readonly workflow: string;
  readonly reusableWorkflow: string;
  readonly settings: DeploySettings;
};

export const WORKSPACE: Deployable = {
  pin: 'tinybird/web-analytics.pin',
  pinFlag: '--deployer',
  workflow: '.github/workflows/deploy-tinybird.yml',
  reusableWorkflow: 'deploy-workspace.yml',
  settings: {
    token: 'TINYBIRD_TOKEN',
    tokenIs: 'admin token',
    variables: { 'deploy host': 'TINYBIRD_HOST' },
  },
};

export const DASHBOARD: Deployable = {
  pin: 'dashboard/web-analytics.pin',
  pinFlag: '--dashboard',
  workflow: '.github/workflows/deploy-dashboard.yml',
  reusableWorkflow: 'deploy-dashboard.yml',
  settings: {
    token: 'CLOUDFLARE_API_TOKEN',
    tokenIs: 'Cloudflare token',
    variables: {
      'Cloudflare account': 'CLOUDFLARE_ACCOUNT_ID',
      'Worker name': 'DASHBOARD_WORKER',
      'dashboard address': 'DASHBOARD_URL',
    },
  },
};

export const pinnedCommit = (files: Files, { pin }: Deployable): string => {
  const commit = files.read(pin)?.trim() ?? '';
  if (!isCommit(commit)) {
    throw new Error(`${pin} must hold one full commit hash.`);
  }
  return commit;
};
