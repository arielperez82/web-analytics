import type { ProxyDeps } from "./endpoint-proxy";
import { type Goal, parseGoalList, parseGoals } from "./goals";
import { isRecord, parseJson } from "./json";

type Env = Readonly<Record<string, string | undefined>>;

export type PublicProject = {
  readonly id: string;
  readonly name: string;
  readonly goals: readonly Goal[];
  readonly goalErrors: readonly string[];
  /** Set on a project someone pasted in, which lasts only for their sign-in. */
  readonly pasted?: true;
};

export type Project = PublicProject & Pick<ProxyDeps, "tinybird" | "tenantId">;

export type LoadedProjects = { readonly projects: readonly Project[] } | { readonly error: string };

const ID = /^[a-z0-9-]{1,40}$/;
const VARIABLE_NAME = /^[A-Z][A-Z0-9_]*$/;
export const MAX_NAME_LENGTH = 60;
export const LOCAL_HOSTS: readonly string[] = ["localhost", "127.0.0.1"];
const SINGLE_PROJECT_ONLY = ["TINYBIRD_TOKEN", "DASHBOARD_TENANT_ID", "DASHBOARD_GOALS"] as const;

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

const originOf = (value: unknown): string | undefined => {
  const raw = text(value);
  if (raw === undefined || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  const secure = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname));
  return secure && url.href === `${url.origin}/` ? url.origin : undefined;
};

const toProject = (entry: unknown, index: number, env: Env): Project | string => {
  if (!isRecord(entry)) return `Project ${index + 1} is not an object`;
  const id = text(entry.id);
  if (id === undefined || !ID.test(id)) return `Project ${index + 1} needs an id of 1 to 40 lowercase letters, digits or -`;
  const label = `Project ${id}`;
  if ("token" in entry) return `${label} has a token in the list; put it in a variable and name that in tokenEnv`;
  const name = text(entry.name);
  if (name === undefined || name.length > MAX_NAME_LENGTH) return `${label} needs a name of 1 to ${MAX_NAME_LENGTH} characters`;
  const host = originOf(entry.host);
  if (host === undefined) return `${label} needs a host such as https://api.tinybird.co`;
  const tenantId = text(entry.tenant);
  if (tenantId === undefined) return `${label} needs a tenant`;
  const tokenEnv = text(entry.tokenEnv);
  if (tokenEnv === undefined || !VARIABLE_NAME.test(tokenEnv))
    return `${label} needs a tokenEnv: the name of the variable that holds its read token`;
  const token = text(env[tokenEnv]);
  if (token === undefined) return `${label} reads its token from ${tokenEnv}, which is not set`;
  const { goals, errors } = parseGoalList(entry.goals ?? [], `The goals of project ${id}`);
  return { id, name, tinybird: { host, token }, tenantId, goals, goalErrors: errors };
};

const repeatedId = (projects: readonly Project[]): string | undefined =>
  projects.find(({ id }, index) => projects.findIndex((other) => other.id === id) !== index)?.id;

const strayVariable = (entries: readonly unknown[], env: Env): string | undefined =>
  SINGLE_PROJECT_ONLY.find(
    (name) => env[name] !== undefined && !entries.some((entry) => isRecord(entry) && entry.tokenEnv === name),
  );

const listedProjects = (raw: string, env: Env): LoadedProjects => {
  if (raw.trim() === "") return { error: "DASHBOARD_PROJECTS is set but blank" };
  const entries = parseJson(raw);
  if (entries === undefined) return { error: "DASHBOARD_PROJECTS is not valid JSON" };
  if (!Array.isArray(entries) || entries.length === 0)
    return { error: "DASHBOARD_PROJECTS must be a JSON array with at least one project" };
  const stray = strayVariable(entries, env);
  if (stray !== undefined) return { error: `${stray} is not used with DASHBOARD_PROJECTS: move it into a project` };
  const results = entries.map((entry, index) => toProject(entry, index, env));
  const problem = results.find((result) => typeof result === "string");
  if (problem !== undefined) return { error: problem };
  const projects = results.filter((result) => typeof result !== "string");
  const repeated = repeatedId(projects);
  return repeated === undefined ? { projects } : { error: `Two projects have the id ${repeated}` };
};

const singleProject = (env: Env): readonly Project[] => {
  const token = text(env.TINYBIRD_TOKEN);
  if (token === undefined) return [];
  const { goals, errors } = parseGoals(env.DASHBOARD_GOALS);
  return [
    {
      id: "default",
      name: "Default",
      tinybird: { host: env.TINYBIRD_HOST ?? "", token },
      tenantId: env.DASHBOARD_TENANT_ID,
      goals,
      goalErrors: errors,
    },
  ];
};

export const loadProjects = (env: Env): LoadedProjects => {
  if (env.DASHBOARD_PROJECTS !== undefined) return listedProjects(env.DASHBOARD_PROJECTS, env);
  const projects = singleProject(env);
  return projects.length === 0 && text(env.DASHBOARD_TENANT_ID) !== undefined
    ? { error: "DASHBOARD_TENANT_ID is set, but TINYBIRD_TOKEN is not" }
    : { projects };
};

export const publicProjects = (projects: readonly Project[]): readonly PublicProject[] =>
  projects.map(({ id, name, goals, goalErrors, pasted }) => ({ id, name, goals, goalErrors, ...(pasted ? { pasted } : {}) }));
