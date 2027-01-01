import Link from "next/link";
import { redirect } from "next/navigation";

import { PastedProjects } from "@/components/PastedProjects";
import { ProjectForm } from "@/components/ProjectForm";
import { SignOutButton } from "@/components/SignOutButton";
import { publicProjects } from "@/lib/projects";
import { signInUrl } from "@/lib/sign-in-redirect";
import { currentViewer } from "@/lib/viewer";

const ProjectsPage = async () => {
  const { email, loaded } = await currentViewer();
  if (email === undefined) redirect(signInUrl("/projects", ""));
  const projects = "error" in loaded ? [] : publicProjects(loaded.projects);
  const pasted = projects.filter(({ pasted }) => pasted);
  return (
    <main className="projects-page">
      <h1>Add a project</h1>
      {"error" in loaded && <p role="alert">{loaded.error}</p>}
      <ProjectForm />
      {pasted.length > 0 && (
        <section>
          <h2>Projects you added</h2>
          <PastedProjects projects={pasted} />
        </section>
      )}
      <footer>
        {projects.length > 0 && <Link href="/">Back to the dashboard</Link>}
        <SignOutButton />
      </footer>
    </main>
  );
};

export default ProjectsPage;
