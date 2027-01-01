import { proxyEndpoint } from "@/lib/endpoint-proxy";
import { answerForProject } from "@/lib/project-request";
import { currentViewer } from "@/lib/viewer";
import { workspaceFilters } from "@/lib/workspace-filters";

export const dynamic = "force-dynamic";

export const GET = async (
  request: Request,
  { params }: { params: Promise<{ name: string }> },
) => {
  const { name } = await params;
  const { email, loaded } = await currentViewer();
  const authenticated = email !== undefined;
  const result = await answerForProject(
    { query: new URL(request.url).searchParams, authenticated, loaded },
    ({ project: { tinybird, tenantId }, query }) =>
      proxyEndpoint({ name, query, authenticated }, { tinybird, tenantId, filtersOf: workspaceFilters, fetch }),
  );
  return Response.json(result.body, { status: result.status });
};
