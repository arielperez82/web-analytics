import Link from "next/link";
import { redirect } from "next/navigation";

import { ProjectsPanel } from "@/components/ProjectsPanel";
import { SignOutButton } from "@/components/SignOutButton";
import { publicProjects } from "@/lib/projects";
import { signInUrl } from "@/lib/sign-in-redirect";
import { currentViewer } from "@/lib/viewer";

const ProjectsPage = async () => {
  const { email, loaded } = await currentViewer();
  if (email === undefined) redirect(signInUrl("/projects", ""));
  const projects = "error" in loaded ? [] : publicProjects(loaded.projects);
  return (
    <main className="projects-page">
      <h1>Add a project</h1>
      <ProjectsPanel projects={projects} problem={"error" in loaded ? loaded.error : undefined} />
      <footer>
        {projects.length > 0 && <Link href="/">Back to the dashboard</Link>}
        <SignOutButton />
      </footer>
      <p className="muted">Signed in as {email}</p>
    </main>
  );
};

export default ProjectsPage;
