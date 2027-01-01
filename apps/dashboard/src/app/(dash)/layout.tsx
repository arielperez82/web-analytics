import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Shell } from "@/components/Shell";
import { publicProjects } from "@/lib/projects";
import { currentViewer } from "@/lib/viewer";

const Layout = async ({ children }: { children: ReactNode }) => {
  const { email, loaded } = await currentViewer();
  if (email === undefined) redirect("/login");
  if (!("error" in loaded) && loaded.projects.length === 0) redirect("/projects");
  const settings = "error" in loaded ? { projects: [], projectsError: loaded.error } : { projects: publicProjects(loaded.projects) };
  return (
    <Suspense>
      <Shell email={email} {...settings}>{children}</Shell>
    </Suspense>
  );
};

export default Layout;
