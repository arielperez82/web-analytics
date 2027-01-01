"use client";

import { useEffect, useState } from "react";

import { type Metric, METRICS, type Trend } from "./metrics";
import { UNSUPPORTED_STATUS } from "./older-workspace";
import { useProject, useProjectState } from "./project-scope";
import { redirectToSignIn } from "./sign-in-redirect";

export type TrendPoint = {
  readonly label: string;
  readonly current: number | null;
  readonly previousLabel: string | null;
  readonly previous: number | null;
};

export type { Metric, Trend };

export type MetricSeries = Readonly<Partial<Record<Trend, readonly TrendPoint[]>>>;

const isMetricSeries = (value: unknown): value is MetricSeries =>
  typeof value === "object" && value !== null && METRICS.some((metric) => Array.isArray((value as Record<string, unknown>)[metric]));

type State = {
  readonly series: MetricSeries | undefined;
  readonly error: string | undefined;
  /** Why the workspace cannot answer at all. Unlike an error, asking again cannot help. */
  readonly unsupported: string | undefined;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly retry: () => void;
};

const IDLE = { series: undefined, error: undefined, unsupported: undefined, loading: true, refreshing: false } as const;

export const useSeries = (params: Readonly<Record<string, string | undefined>>): State => {
  const { id: project } = useProject();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useProjectState<Omit<State, "retry">>(IDLE);
  const query = new URLSearchParams(
    Object.entries({ ...params, project }).flatMap(([key, value]) => (value !== undefined ? [[key, value] as [string, string]] : [])),
  ).toString();

  useEffect(() => {
    const controller = new AbortController();
    setState((previous) => ({ ...previous, loading: previous.series === undefined, refreshing: previous.series !== undefined, error: undefined, unsupported: undefined }));
    fetch(`/api/series?${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (redirectToSignIn(response.status, window.location)) return;
        const body = (await response.json()) as { series?: unknown; error?: string };
        if (controller.signal.aborted) return;
        if (response.status === UNSUPPORTED_STATUS) {
          setState(() => ({ ...IDLE, unsupported: body.error, loading: false }));
          return;
        }
        if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
        const { series } = body;
        if (!isMetricSeries(series)) throw new Error("The series answer had no data");
        setState(() => ({ series, error: undefined, unsupported: undefined, loading: false, refreshing: false }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          series: previous.series,
          error: error instanceof Error ? error.message : "Request failed",
          unsupported: undefined,
          loading: false,
          refreshing: false,
        }));
      });
    return () => controller.abort();
  }, [query, attempt, setState]);

  return { ...state, retry: () => setAttempt((count) => count + 1) };
};
