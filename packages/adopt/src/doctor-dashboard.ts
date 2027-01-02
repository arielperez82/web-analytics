import { type Check } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { DASHBOARD } from './deployable.ts';
import { checkDeploySettings } from './doctor-deploy-settings.ts';
import { checkPin } from './doctor-pin.ts';

export const checkDashboard = async ({
  files,
  github,
  environment,
}: {
  readonly files: Files;
  readonly github: AskGithub;
  readonly environment: string;
}): Promise<readonly Check[]> => {
  const { pin, workflow } = checkPin(files, DASHBOARD);
  return [
    pin,
    workflow,
    ...(await checkDeploySettings({
      github,
      environment,
      settings: DASHBOARD.settings,
    })),
  ];
};
