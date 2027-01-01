import { getServerSession } from "next-auth";

import { buildAuthOptions } from "@/lib/auth-options";
import { proxyEndpoint } from "@/lib/endpoint-proxy";
import { answerForProject } from "@/lib/project-request";
import { loadProjects } from "@/lib/projects";
import { workspaceFilters } from "@/lib/workspace-filters";

export const dynamic = "force-dynamic";

export const GET = async (
  request: Request,
  { params }: { params: Promise<{ name: string }> },
) => {
  const { name } = await params;
  const session = await getServerSession(buildAuthOptions(process.env));
  const authenticated = Boolean(session?.user?.email);
  const result = await answerForProject(
    { query: new URL(request.url).searchParams, authenticated, loaded: loadProjects(process.env) },
    ({ project: { tinybird, tenantId }, query }) =>
      proxyEndpoint({ name, query, authenticated }, { tinybird, tenantId, filtersOf: workspaceFilters, fetch }),
  );
  return Response.json(result.body, { status: result.status });
};
