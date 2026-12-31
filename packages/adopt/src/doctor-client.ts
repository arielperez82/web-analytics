import { type Check, fail, isRecord, ok, skip } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { type AskTinybird } from './workspace.ts';

type ClientInputs = {
  readonly files: Files;
  readonly github: AskGithub;
  readonly environment: string;
  readonly tracker?: AskTinybird;
};

const WORKFLOWS = '.github/workflows';
const SITE_VARIABLES = ['TINYBIRD_HOST', 'TINYBIRD_TRACKER_TOKEN'] as const;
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
  const permission = `web-analytics/tar.gz/${commit ?? ''}#path:/packages/client: true`;
  const permitted =
    commit !== undefined &&
    (files.read('pnpm-workspace.yaml') ?? '').includes(permission);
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
  return {
    name,
    ...(stored === 403
      ? ok('It can send events to the landing, and not to analytics_events.')
      : fail(
          'This token is public, and it can do more than send events to the landing: use the workspace token named tracker.'
        )),
  };
};

const placeOf = async (
  { github, environment }: ClientInputs,
  variable: string
): Promise<'environment' | 'nowhere' | 'repo'> => {
  if ((await github(`/actions/variables/${variable}`)) !== undefined) {
    return 'repo';
  }
  const scoped = await github(
    `/environments/${encodeURIComponent(environment)}/variables/${variable}`
  );
  return scoped === undefined ? 'nowhere' : 'environment';
};

const namesEnvironment = (workflow: string, environment: string): boolean =>
  workflow.split('\n').some((line, index, lines) => {
    const [key, value] = line.trim().split(/:\s*/, 2);
    if (key !== 'environment') return false;
    const name =
      value === '' ? lines[index + 1]?.trim().split(/:\s*/, 2)[1] : value;
    return name?.replaceAll(/["']/g, '') === environment;
  });

const workflowsMissingEnvironment = ({
  files,
  environment,
}: ClientInputs): readonly string[] =>
  files.list(WORKFLOWS).filter(file => {
    const workflow = files.read(`${WORKFLOWS}/${file}`) ?? '';
    return (
      workflow.includes('vars.TINYBIRD_TRACKER_TOKEN') &&
      !namesEnvironment(workflow, environment)
    );
  });

const checkSiteVariables = async (inputs: ClientInputs): Promise<Check> => {
  const name = 'site variables';
  const { environment } = inputs;
  if (environment === '') {
    return {
      name,
      ...skip('Give --environment <name> to check the GitHub variables.'),
    };
  }
  const places = await Promise.all(
    SITE_VARIABLES.map(async variable => ({
      variable,
      place: await placeOf(inputs, variable),
    }))
  );
  const missing = places.filter(({ place }) => place === 'nowhere');
  if (missing.length > 0) {
    const names = missing.map(({ variable }) => variable).join(' and ');
    return {
      name,
      ...fail(`${names} is on neither the repo nor ${environment}.`),
    };
  }
  const blind = places.some(({ place }) => place === 'environment')
    ? workflowsMissingEnvironment(inputs)
    : [];
  return {
    name,
    ...(blind.length === 0
      ? ok('The site build can read its Tinybird variables.')
      : fail(
          `${blind.join(', ')} reads variables that live on ${environment} but names no such environment, ` +
            `so it gets empty values: add environment: ${environment} to the job.`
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
