import { fail, ok } from './check.js';
import { ignoresLogin, LOGIN_IGNORE } from './deploy-directory.js';
import { WORKSPACE } from './deployable.js';
import { checkDeploySettings } from './doctor-deploy-settings.js';
import { checkPin } from './doctor-pin.js';
const OLD_PIN = 'tinybird.pin';
const checkOldPin = (files, pin) => pin.status === 'fail' || files.read(OLD_PIN) === undefined
    ? pin
    : {
        name: pin.name,
        ...fail(`Only ${WORKSPACE.pin} is read now: delete ${OLD_PIN}.`),
    };
const checkLoginFile = (files) => ({
    name: 'login file',
    ...(ignoresLogin(files.read(LOGIN_IGNORE) ?? '')
        ? ok('Git ignores tinybird/.tinyb, where tb login keeps an admin token.')
        : fail(`${LOGIN_IGNORE} must list .tinyb, where tb login keeps an admin token: run pin <analytics-vN> --deployer.`)),
});
export const checkDeployer = async ({ files, github, environment, }) => {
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
