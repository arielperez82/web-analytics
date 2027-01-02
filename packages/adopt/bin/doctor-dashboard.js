import { DASHBOARD } from './deployable.js';
import { checkDeploySettings } from './doctor-deploy-settings.js';
import { checkPin } from './doctor-pin.js';
export const checkDashboard = async ({ files, github, environment, }) => {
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
