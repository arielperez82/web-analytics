import { type Check, fail, isRecord, ok, skip } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { checkSiteVariables } from './doctor-site-variables.ts';
import { permitsClientBuild } from './pin-client.ts';
import { type AskTinybird } from './workspace.ts';

type ClientInputs = {
  readonly files: Files;
  readonly github: AskGithub;
  readonly environment: string;
  readonly tracker?: AskTinybird;
};

const CLIENT_SPEC =
  /^github:arielperez82\/web-analytics#([0-9a-f]{40})&path:\/packages\/client$/;

const parsedJson = (source: string): unknown => {
  try {
    return JSON.parse(source);
  } catch {
    return undefined;
  }
};

const clientCommit = (files: Files): string | undefined => {
  const manifest = parsedJson(files.read('package.json') ?? '');
  const dependencies = isRecord(manifest) ? manifest['dependencies'] : {};
  const spec = isRecord(dependencies) ? dependencies['tinybird-analytics'] : '';
  return CLIENT_SPEC.exec(String(spec))?.[1];
};

const checkPin = (commit: string | undefined): Check => ({
  name: 'client pin',
  ...(commit === undefined
    ? fail(
        'package.json does not pin tinybird-analytics to a full commit: run pin <analytics-vN> --client.'
      )
    : ok(`tinybird-analytics is pinned to ${commit}.`)),
});

const checkBuildPermission = (
  files: Files,
  commit: string | undefined
): Check => {
  const source = files.read('pnpm-workspace.yaml') ?? '';
  const permitted =
    commit !== undefined && permitsClientBuild({ source, commit });
  return {
    name: 'client build permission',
    ...(permitted
      ? ok('pnpm may build the pinned client.')
      : fail(
          'pnpm-workspace.yaml does not let pnpm build the pinned client, so installs fail: pin again.'
        )),
  };
};

const checkTracker = async (
  tracker: AskTinybird | undefined
): Promise<Check> => {
  const name = 'tracker token';
  if (tracker === undefined) {
    return {
      name,
      ...skip('Set TINYBIRD_HOST and TINYBIRD_TRACKER_TOKEN to check it.'),
    };
  }
  const sendNothingTo = async (table: string): Promise<number> => {
    const path = `/v0/events?name=${table}`;
    return (await tracker({ method: 'POST', path })).status;
  };
  const landing = await sendNothingTo('analytics_events_landing');
  if (landing !== 202 && landing !== 200) {
    return {
      name,
      ...fail(
        `The workspace answered ${String(landing)}: the token cannot send events to analytics_events_landing.`
      ),
    };
  }
  const stored = await sendNothingTo('analytics_events');
  if (stored === 403) {
    return {
      name,
      ...ok('It can send events to the landing, and not to analytics_events.'),
    };
  }
  return {
    name,
    ...(stored === 202 || stored === 200
      ? fail(
          'This token is public, and it can do more than send events to the landing: use the workspace token named tracker.'
        )
      : fail(
          `The workspace answered ${String(stored)} for analytics_events, so this cannot tell whether the token is limited: try again.`
        )),
  };
};

export const checkClient = async (
  inputs: ClientInputs
): Promise<readonly Check[]> => {
  const commit = clientCommit(inputs.files);
  return [
    checkPin(commit),
    checkBuildPermission(inputs.files, commit),
    await checkSiteVariables(inputs),
    await checkTracker(inputs.tracker),
  ];
};
