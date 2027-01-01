import { answerForProject } from "@/lib/project-request";
import { loadSeries } from "@/lib/series-loader";
import { currentViewer } from "@/lib/viewer";
import { workspaceFilters } from "@/lib/workspace-filters";

export const dynamic = "force-dynamic";

export const GET = async (request: Request) => {
  const { email, loaded } = await currentViewer();
  const authenticated = email !== undefined;
  const result = await answerForProject(
    { query: new URL(request.url).searchParams, authenticated, loaded },
    ({ project: { tinybird, tenantId }, query }) =>
      loadSeries({ query, authenticated }, { tinybird, tenantId, filtersOf: workspaceFilters, fetch, now: () => new Date() }),
  );
  return Response.json(result.body, { status: result.status });
};
