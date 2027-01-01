import { getServerSession } from "next-auth";
import { cookies } from "next/headers";

import { buildAuthOptions } from "./auth-options";
import { projectsFor } from "./pasted-projects";
import { type LoadedProjects, loadProjects } from "./projects";

type Viewer = { readonly email: string | undefined; readonly loaded: LoadedProjects };

/** Who is asking and the projects they can see, for every page and route alike. */
export const currentViewer = async (): Promise<Viewer> => {
  const session = await getServerSession(buildAuthOptions(process.env));
  const email = session?.user?.email || undefined;
  return {
    email,
    loaded:
      email === undefined
        ? loadProjects(process.env)
        : await projectsFor({ env: process.env, cookies: (await cookies()).getAll(), email }),
  };
};
