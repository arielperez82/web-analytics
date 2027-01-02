import { isPastedId, PASTED_PROJECT_ENDED } from "./pasted-id";
import type { LoadedProjects, Project } from "./projects";

type Answer = { readonly status: number; readonly body: unknown };

type ProjectRequest = {
  readonly query: URLSearchParams;
  readonly authenticated: boolean;
  readonly loaded: LoadedProjects;
};

type AskProject = (chosen: { readonly project: Project; readonly query: URLSearchParams }) => Promise<Answer>;

const refused = (status: number, error: string): Answer => ({ status, body: { error } });

const chosenProject = (projects: readonly Project[], asked: readonly string[]): Project | string => {
  if (asked.length > 1) return "Give one project";
  const [id] = asked;
  if (id === undefined || id === "") {
    const [only, ...others] = projects.filter(({ pasted }) => !pasted);
    return only !== undefined && others.length === 0 ? only : "project is required";
  }
  return projects.find((project) => project.id === id) ?? (isPastedId(id) ? PASTED_PROJECT_ENDED : "Unknown project");
};

export const answerForProject = async (
  { query, authenticated, loaded }: ProjectRequest,
  ask: AskProject,
): Promise<Answer> => {
  if (!authenticated) return refused(401, "Unauthorized");
  if ("error" in loaded) return refused(500, loaded.error);
  const project = chosenProject(loaded.projects, query.getAll("project"));
  if (typeof project === "string") return refused(400, project);
  return ask({ project, query: new URLSearchParams([...query].filter(([key]) => key !== "project")) });
};
