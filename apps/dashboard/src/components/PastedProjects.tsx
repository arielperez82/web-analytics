"use client";

import { useState } from "react";

import { Button } from "@/ds/Button";
import type { PublicProject } from "@/lib/projects";

type PastedProjectsProps = {
  readonly projects: readonly Pick<PublicProject, "id" | "name">[];
  readonly onRemoved?: () => void;
};

const remove = async (id: string): Promise<boolean> => {
  try {
    const { ok } = await fetch(`/api/projects?${new URLSearchParams({ project: id }).toString()}`, { method: "DELETE" });
    return ok;
  } catch {
    return false;
  }
};

export const PastedProjects = ({ projects, onRemoved = () => window.location.reload() }: PastedProjectsProps) => {
  const [failed, setFailed] = useState<string>();
  return (
    <>
      <ul className="pasted-projects">
        {projects.map(({ id, name }) => (
          <li key={id}>
            <span>{name}</span>
            <Button
              label={`Remove ${name}`}
              onClick={() => void remove(id).then((removed) => (removed ? onRemoved() : setFailed(name)))}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {failed !== undefined && <p role="alert">{failed} could not be removed. Try again.</p>}
    </>
  );
};
