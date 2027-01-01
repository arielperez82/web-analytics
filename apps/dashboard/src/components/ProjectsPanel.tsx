import type { PublicProject } from "@/lib/projects";

import { PastedProjects } from "./PastedProjects";
import { ProjectForm } from "./ProjectForm";

type ProjectsPanelProps = {
  readonly projects: readonly PublicProject[];
  /** What is wrong with the settings. Nothing can be added until it is fixed. */
  readonly problem?: string;
};

export const ProjectsPanel = ({ projects, problem }: ProjectsPanelProps) => {
  const pasted = projects.filter((project) => project.pasted);
  return (
    <>
      {problem === undefined ? <ProjectForm /> : <p role="alert">{problem}</p>}
      {pasted.length > 0 && (
        <section>
          <h2>Projects you added</h2>
          <PastedProjects projects={pasted} />
        </section>
      )}
    </>
  );
};
