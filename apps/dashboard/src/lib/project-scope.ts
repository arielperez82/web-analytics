"use client";

import { createContext, useCallback, useContext, useState } from "react";

import type { PublicProject } from "./projects";

/** The project on screen. It has no id when the dashboard has only one, so requests need not name it. */
export type ProjectScope = Pick<PublicProject, "goals" | "goalErrors"> & { readonly id: string | undefined };

const ProjectContext = createContext<ProjectScope>({ id: undefined, goals: [], goalErrors: [] });

export const ProjectProvider = ProjectContext.Provider;

export const useProject = (): ProjectScope => useContext(ProjectContext);

/** State that belongs to the project it was set under: on any other project it reads as idle, from the first render. */
export const useProjectState = <S,>(idle: S): readonly [S, (next: (previous: S) => S) => void] => {
  const { id } = useProject();
  const [held, setHeld] = useState({ id, state: idle });
  const setState = useCallback(
    (next: (previous: S) => S) => setHeld((last) => ({ id, state: next(last.id === id ? last.state : idle) })),
    [id, idle],
  );
  return [held.id === id ? held.state : idle, setState];
};
