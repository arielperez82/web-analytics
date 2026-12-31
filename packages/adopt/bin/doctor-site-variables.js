import { fail, isRecord, ok, skip } from './check.js';
import { parsedYaml } from './parsed-yaml.js';
const WORKFLOWS = '.github/workflows';
const SITE_VARIABLES = ['TINYBIRD_HOST', 'TINYBIRD_TRACKER_TOKEN'];
const environmentOf = (job) => {
    const environment = isRecord(job) ? job['environment'] : undefined;
    const name = isRecord(environment) ? environment['name'] : environment;
    return typeof name === 'string' ? name : undefined;
};
const reads = (part, variable) => (JSON.stringify(part) ?? '').includes(`vars.${variable}`);
const readersIn = (file, source, variable) => {
    const workflow = parsedYaml(source);
    if (!isRecord(workflow))
        return [];
    const { jobs, ...aboveTheJobs } = workflow;
    const readingJobs = Object.values(isRecord(jobs) ? jobs : {})
        .filter(job => reads(job, variable))
        .map(job => ({ file, environment: environmentOf(job) }));
    return reads(aboveTheJobs, variable)
        ? [{ file, environment: undefined }, ...readingJobs]
        : readingJobs;
};
const isOnRepo = async (github, variable) => (await github(`/actions/variables/${variable}`)) !== undefined;
const isOnEnvironment = async ({ github, environment }, variable) => (await github(`/environments/${encodeURIComponent(environment)}/variables/${variable}`)) !== undefined;
const problemWith = async (inputs, variable) => {
    const { files, github, environment } = inputs;
    const onRepo = await isOnRepo(github, variable);
    if (!onRepo && !(await isOnEnvironment(inputs, variable))) {
        return `${variable} is on neither the repo nor ${environment}.`;
    }
    const readers = files
        .list(WORKFLOWS)
        .flatMap(file => readersIn(file, files.read(`${WORKFLOWS}/${file}`) ?? '', variable));
    if (readers.length === 0) {
        return `No workflow that can be read passes vars.${variable} to a job, so the site is built without it.`;
    }
    const blind = readers.filter(reader => reader.environment !== environment);
    return onRepo || blind.length === 0
        ? undefined
        : `${variable} is on ${environment}, but ${blind[0]?.file ?? ''} reads it in a job that does not name it, ` +
            `so it is empty there: add environment: ${environment} to that job.`;
};
export const checkSiteVariables = async (inputs) => {
    const name = 'site variables';
    if (inputs.environment === '') {
        return {
            name,
            ...skip('Give --environment <name> to check the GitHub variables.'),
        };
    }
    const problems = await Promise.all(SITE_VARIABLES.map(variable => problemWith(inputs, variable)));
    const found = problems.filter(problem => problem !== undefined);
    return {
        name,
        ...(found.length === 0
            ? ok('The site build can read its Tinybird variables.')
            : fail(found.join(' '))),
    };
};
