import { getServerSession } from "next-auth";

import { buildAuthOptions } from "@/lib/auth-options";
import { answerForProject } from "@/lib/project-request";
import { loadProjects } from "@/lib/projects";
import { loadSeries } from "@/lib/series-loader";
import { workspaceFilters } from "@/lib/workspace-filters";

export const dynamic = "force-dynamic";

export const GET = async (request: Request) => {
  const session = await getServerSession(buildAuthOptions(process.env));
  const authenticated = Boolean(session?.user?.email);
  const result = await answerForProject(
    { query: new URL(request.url).searchParams, authenticated, loaded: loadProjects(process.env) },
    ({ project: { tinybird, tenantId }, query }) =>
      loadSeries({ query, authenticated }, { tinybird, tenantId, filtersOf: workspaceFilters, fetch, now: () => new Date() }),
  );
  return Response.json(result.body, { status: result.status });
};
