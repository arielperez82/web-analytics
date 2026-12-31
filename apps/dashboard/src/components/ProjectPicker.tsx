import type { PublicProject } from "@/lib/projects";

type ProjectPickerProps = {
  readonly projects: readonly PublicProject[];
  readonly chosen: string | undefined;
  readonly onChoose: (id: string) => void;
};

export const ProjectPicker = ({ projects, chosen, onChoose }: ProjectPickerProps) => (
  <select aria-label="Project" value={chosen ?? ""} onChange={(event) => onChoose(event.target.value)}>
    {chosen === undefined && (
      <option value="" disabled>
        Choose a project
      </option>
    )}
    {projects.map(({ id, name }) => (
      <option key={id} value={id}>
        {name}
      </option>
    ))}
  </select>
);
