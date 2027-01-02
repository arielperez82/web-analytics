import { type Check, fail, ok } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { ignoresLogin, LOGIN_IGNORE } from './deploy-directory.ts';
import { WORKSPACE } from './deployable.ts';
import { checkDeploySettings } from './doctor-deploy-settings.ts';
import { checkPin } from './doctor-pin.ts';

const OLD_PIN = 'tinybird.pin';

const checkOldPin = (files: Files, pin: Check): Check =>
  pin.status === 'fail' || files.read(OLD_PIN) === undefined
    ? pin
    : {
        name: pin.name,
        ...fail(`Only ${WORKSPACE.pin} is read now: delete ${OLD_PIN}.`),
      };

const checkLoginFile = (files: Files): Check => ({
  name: 'login file',
  ...(ignoresLogin(files.read(LOGIN_IGNORE) ?? '')
    ? ok('Git ignores tinybird/.tinyb, where tb login keeps an admin token.')
    : fail(
        `${LOGIN_IGNORE} must list .tinyb, where tb login keeps an admin token: run pin <analytics-vN> --deployer.`
      )),
});

export const checkDeployer = async ({
  files,
  github,
  environment,
}: {
  readonly files: Files;
  readonly github: AskGithub;
  readonly environment: string;
}): Promise<readonly Check[]> => {
  const { pin, workflow } = checkPin(files, WORKSPACE);
  return [
    checkOldPin(files, pin),
    checkLoginFile(files),
    workflow,
    ...(await checkDeploySettings({
      github,
      environment,
      settings: WORKSPACE.settings,
    })),
  ];
};
