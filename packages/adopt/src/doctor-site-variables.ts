import { type Check, fail, isRecord, ok, skip } from './check.ts';
import { type AskGithub, type Files } from './cli-ports.ts';
import { parsedYaml } from './parsed-yaml.ts';

type SiteInputs = {
  readonly files: Files;
  readonly github: AskGithub;
  readonly environment: string;
};

type Reader = {
  readonly file: string;
  readonly environment: string | undefined;
};

type Variable = (typeof SITE_VARIABLES)[number];

const WORKFLOWS = '.github/workflows';
const SITE_VARIABLES = ['TINYBIRD_HOST', 'TINYBIRD_TRACKER_TOKEN'] as const;

const environmentOf = (job: unknown): string | undefined => {
  const environment = isRecord(job) ? job['environment'] : undefined;
  const name = isRecord(environment) ? environment['name'] : environment;
  return typeof name === 'string' ? name : undefined;
};

const reads = (part: unknown, variable: Variable): boolean =>
  (JSON.stringify(part) ?? '').includes(`vars.${variable}`);

const readersIn = (
  file: string,
  source: string,
  variable: Variable
): readonly Reader[] => {
  const workflow = parsedYaml(source);
  if (!isRecord(workflow)) return [];
  const { jobs, ...aboveTheJobs } = workflow;
  const readingJobs = Object.values(isRecord(jobs) ? jobs : {})
    .filter(job => reads(job, variable))
    .map(job => ({ file, environment: environmentOf(job) }));
  return reads(aboveTheJobs, variable)
    ? [{ file, environment: undefined }, ...readingJobs]
    : readingJobs;
};

const isOnRepo = async (
  github: AskGithub,
  variable: Variable
): Promise<boolean> =>
  (await github(`/actions/variables/${variable}`)) !== undefined;

const isOnEnvironment = async (
  { github, environment }: SiteInputs,
  variable: Variable
): Promise<boolean> =>
  (await github(
    `/environments/${encodeURIComponent(environment)}/variables/${variable}`
  )) !== undefined;

const problemWith = async (
  inputs: SiteInputs,
  variable: Variable
): Promise<string | undefined> => {
  const { files, github, environment } = inputs;
  const onRepo = await isOnRepo(github, variable);
  if (!onRepo && !(await isOnEnvironment(inputs, variable))) {
    return `${variable} is on neither the repo nor ${environment}.`;
  }
  const readers = files
    .list(WORKFLOWS)
    .flatMap(file =>
      readersIn(file, files.read(`${WORKFLOWS}/${file}`) ?? '', variable)
    );
  if (readers.length === 0) {
    return `No workflow that can be read passes vars.${variable} to a job, so the site is built without it.`;
  }
  const blind = readers.filter(reader => reader.environment !== environment);
  return onRepo || blind.length === 0
    ? undefined
    : `${variable} is on ${environment}, but ${blind[0]?.file ?? ''} reads it in a job that does not name it, ` +
        `so it is empty there: add environment: ${environment} to that job.`;
};

export const checkSiteVariables = async (
  inputs: SiteInputs
): Promise<Check> => {
  const name = 'site variables';
  if (inputs.environment === '') {
    return {
      name,
      ...skip('Give --environment <name> to check the GitHub variables.'),
    };
  }
  const problems = await Promise.all(
    SITE_VARIABLES.map(variable => problemWith(inputs, variable))
  );
  const found = problems.filter(problem => problem !== undefined);
  return {
    name,
    ...(found.length === 0
      ? ok('The site build can read its Tinybird variables.')
      : fail(found.join(' '))),
  };
};
