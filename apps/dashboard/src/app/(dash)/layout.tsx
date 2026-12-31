import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Shell } from "@/components/Shell";
import { buildAuthOptions } from "@/lib/auth-options";
import { loadProjects, publicProjects } from "@/lib/projects";

const Layout = async ({ children }: { children: ReactNode }) => {
  const session = await getServerSession(buildAuthOptions(process.env));
  if (!session?.user?.email) redirect("/login");
  const loaded = loadProjects(process.env);
  const settings = "error" in loaded ? { projects: [], projectsError: loaded.error } : { projects: publicProjects(loaded.projects) };
  return (
    <Suspense>
      <Shell email={session.user.email} {...settings}>{children}</Shell>
    </Suspense>
  );
};

export default Layout;
