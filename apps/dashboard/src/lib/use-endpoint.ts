"use client";

import { useEffect, useState } from "react";

import { UNSUPPORTED_STATUS } from "./older-workspace";
import { useProject, useProjectState } from "./project-scope";
import { redirectToSignIn } from "./sign-in-redirect";

type State<T> = {
  readonly data: readonly T[] | undefined;
  readonly error: string | undefined;
  /** Why the workspace cannot answer at all. Unlike an error, asking again cannot help. */
  readonly unsupported: string | undefined;
  readonly status: number | undefined;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly retry: () => void;
};

const IDLE = { data: undefined, error: undefined, unsupported: undefined, status: undefined, loading: true, refreshing: false } as const;

class EndpointError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const useEndpoint = <T,>(
  name: string,
  params: Readonly<Record<string, string | undefined>>,
  enabled = true,
): State<T> => {
  const { id: project } = useProject();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useProjectState<Omit<State<T>, "retry">>(IDLE);
  const query = new URLSearchParams(
    Object.entries({ ...params, project }).flatMap(([key, value]) =>
      value !== undefined ? [[key, value] as [string, string]] : [],
    ),
  ).toString();

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    setState((previous) => ({ ...previous, loading: previous.data === undefined, refreshing: previous.data !== undefined, error: undefined, unsupported: undefined }));
    fetch(`/api/endpoints/${name}?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (redirectToSignIn(response.status, window.location)) return;
        const body = (await response.json()) as { data?: T[]; error?: string };
        if (controller.signal.aborted) return;
        if (response.status === UNSUPPORTED_STATUS) {
          setState(() => ({ ...IDLE, unsupported: body.error, status: response.status, loading: false }));
          return;
        }
        if (!response.ok) throw new EndpointError(body.error ?? `HTTP ${response.status}`, response.status);
        setState(() => ({ data: body.data ?? [], error: undefined, unsupported: undefined, status: response.status, loading: false, refreshing: false }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          data: previous.data,
          error: error instanceof Error ? error.message : "Request failed",
          unsupported: undefined,
          status: error instanceof EndpointError ? error.status : undefined,
          loading: false,
          refreshing: false,
        }));
      });
    return () => controller.abort();
  }, [name, query, attempt, enabled, setState]);

  return { ...state, retry: () => setAttempt((count) => count + 1) };
};
