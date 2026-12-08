import type { ReactNode } from "react";

import type { SegmentedOption } from "@/ds/SegmentedControl";
import { MAX_PATH_DEPTH } from "@/lib/conversion-paths";
import { formatPercent } from "@/lib/format";
import type { ComparisonParams } from "@/lib/use-dashboard-state";

import { PointsChangeBadge, presenceBadge, RowLabel } from "./ranked-cells";
import { fmt } from "./ui";

export const ENTRY_STEP = "(entry)";
export const EXIT_STEP = "(exit)";
const NO_SHARE = "–";

export const PATH_DEPTH_OPTIONS: readonly SegmentedOption<string>[] = Array.from({ length: MAX_PATH_DEPTH }, (_, index) => ({
  value: String(index + 1),
  label: String(index + 1),
}));

export type PathRow = {
  readonly steps: readonly string[];
  readonly sessions: number;
  readonly share_percent: number | null;
  readonly bar_percent: number;
  readonly share_change?: number | null;
  readonly status?: string;
  readonly previous_sessions?: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isPathRow = (value: unknown): value is PathRow =>
  isRecord(value) &&
  Array.isArray(value.steps) &&
  value.steps.every((step) => typeof step === "string") &&
  typeof value.sessions === "number" &&
  typeof value.bar_percent === "number";

const PathChange = ({ row }: { row: PathRow }) =>
  presenceBadge(row.status, row.previous_sessions) ?? (typeof row.share_change === "number" ? <PointsChangeBadge change={row.share_change} /> : null);

const Elided = ({ label }: { label: string }) => (
  <li className="path-edge" aria-label={label} title={label}>
    …
  </li>
);

const startOf = (steps: readonly string[]) =>
  steps[0] === ENTRY_STEP ? <li className="path-edge">Entry</li> : <Elided label="Earlier pages" />;

const endOf = (steps: readonly string[]) =>
  steps.at(-1) === EXIT_STEP ? <li className="path-edge">Exit</li> : <Elided label="Later pages" />;

export const PathSteps = ({ steps, anchor, anchorAt }: { steps: readonly string[]; anchor: ReactNode; anchorAt: "start" | "end" }) => {
  const pages = steps.filter((step, position) => !(position === 0 && step === ENTRY_STEP) && !(position === steps.length - 1 && step === EXIT_STEP));
  const anchored = <li className="path-goal">{anchor}</li>;
  return (
    <ol className="path-steps" aria-label="Steps">
      {anchorAt === "start" ? anchored : startOf(steps)}
      {pages.map((page, position) => (
        <li key={`${String(position)}:${page}`}>
          <RowLabel value={page} />
        </li>
      ))}
      {anchorAt === "end" ? anchored : endOf(steps)}
    </ol>
  );
};

export const PathList = <T extends PathRow>({
  rows,
  label,
  comparison,
  stepsOf,
}: {
  rows: readonly T[];
  label: string;
  comparison?: ComparisonParams;
  stepsOf: (row: T) => ReactNode;
}) => (
  <ol className="paths" aria-label={label}>
    {rows.map((row) => (
      <li key={row.steps.join("\u0000")}>
        {stepsOf(row)}
        <div className="path-figures">
          <strong className="num">{fmt(row.sessions)}</strong>
          <span className="muted">{row.share_percent === null ? NO_SHARE : formatPercent(row.share_percent)}</span>
          {comparison !== undefined && <PathChange row={row} />}
        </div>
        <div className="path-track" aria-hidden="true">
          <div className="path-bar" data-bar style={{ width: `${String(row.bar_percent)}%` }} />
        </div>
      </li>
    ))}
  </ol>
);
