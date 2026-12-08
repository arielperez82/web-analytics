"use client";

import { useId, useState } from "react";

import { SegmentedControl, type SegmentedOption } from "@/ds/SegmentedControl";
import { comparisonWords } from "@/lib/comparison-words";
import { DEFAULT_PATH_DEPTH, MAX_PATH_DEPTH } from "@/lib/conversion-paths";
import type { DashboardState } from "@/lib/dashboard-state";
import { describeGoal, type Goal } from "@/lib/goals";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { ConversionFlow } from "./ConversionFlow";
import { isPathRow, PathList, type PathRow, PathSteps } from "./PathList";
import { fmt, Panel, Status } from "./ui";

const TITLE = "Paths to conversion";
const PAGE_SIZE = 100;
const MAX_ROWS = 1000;

const DEPTH_OPTIONS: readonly SegmentedOption<string>[] = Array.from({ length: MAX_PATH_DEPTH }, (_, index) => ({
  value: String(index + 1),
  label: String(index + 1),
}));

type ConversionPathRow = PathRow & {
  readonly conversions: number;
  readonly previous_conversions?: number;
};

const isConversionPathRow = (value: unknown): value is ConversionPathRow =>
  isPathRow(value) && "conversions" in value && typeof value.conversions === "number";

type ConversionPathsReportProps = {
  readonly goals: readonly Goal[];
  readonly goalErrors: readonly string[];
  readonly state: DashboardState;
  readonly params: QueryParams;
  readonly comparison?: ComparisonParams;
  readonly onChange: (next: DashboardState) => void;
};

const PathsResult = ({
  goal,
  depth,
  params,
  comparison,
}: {
  goal: Goal;
  depth: number;
  params: QueryParams;
  comparison?: ComparisonParams;
}) => {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { data, loading, error, refreshing, retry } = useEndpoint<unknown>("conversion_paths", {
    ...params,
    ...comparison,
    ...describeGoal(goal).query,
    goal_denominator: undefined,
    depth: String(depth),
    limit: String(limit),
    include_previous_period: comparison === undefined ? undefined : "true",
  });
  const rows = (data ?? []).filter(isConversionPathRow);
  const first = rows[0];
  return (
    <>
      <Status loading={loading} refreshing={refreshing} error={error} stale={data !== undefined} empty={data?.length === 0} onRetry={retry} />
      {first !== undefined && (
        <p className="path-total">
          <strong>{`${fmt(first.conversions)} converting sessions`}</strong>
          {comparison !== undefined && first.previous_conversions !== undefined && (
            <span className="muted">{` · ${fmt(first.previous_conversions)} in the ${comparisonWords(comparison.compare)}`}</span>
          )}
        </p>
      )}
      {rows.length > 0 && (
        <PathList rows={rows} label="Conversion paths" comparison={comparison} stepsOf={(row) => <PathSteps steps={row.steps} anchor={goal.name} anchorAt="end" />} />
      )}
      {rows.length >= limit && limit < MAX_ROWS && (
        <button type="button" onClick={() => setLimit((current) => Math.min(current + PAGE_SIZE, MAX_ROWS))}>
          Show more
        </button>
      )}
    </>
  );
};

const FlowFigure = ({ goal, depth, params, comparison }: { goal: Goal; depth: number; params: QueryParams; comparison?: ComparisonParams }) => (
  <figure className="flow">
    <ConversionFlow goal={goal} depth={depth} params={params} />
    <figcaption className="muted">
      {`Converting sessions flow left to right into ${goal.name}, each column a step nearer, widths by sessions. The list below gives each path in full.`}
      {comparison === undefined ? "" : ` The diagram shows this period; the list compares it with the ${comparisonWords(comparison.compare)}.`}
    </figcaption>
  </figure>
);

const GoalErrors = ({ errors }: { errors: readonly string[] }) =>
  errors.length === 0 ? null : (
    <div className="state" role="alert">
      {errors.map((message) => (
        <p key={message} className="error">
          {message}
        </p>
      ))}
    </div>
  );

export const ConversionPathsReport = ({ goals, goalErrors, state, params, comparison, onChange }: ConversionPathsReportProps) => {
  const goalPicker = useId();
  const goal = goals.find((candidate) => candidate.name === state.goal) ?? goals[0];
  if (goal === undefined)
    return (
      <Panel title={TITLE}>
        <GoalErrors errors={goalErrors} />
        <p className="muted">
          Conversion paths show the pages sessions took to a goal. Configure goals in DASHBOARD_GOALS to see them here.
        </p>
      </Panel>
    );
  const depth = state.depth ?? DEFAULT_PATH_DEPTH;
  const { label, key } = describeGoal(goal);
  return (
    <Panel title={`${TITLE} · ${goal.name} · ${label}`}>
      <GoalErrors errors={goalErrors} />
      <div className="path-controls">
        <span className="path-goal-picker">
          <label htmlFor={goalPicker}>Goal</label>
          <select id={goalPicker} value={goal.name} onChange={(event) => onChange({ ...state, goal: event.target.value })}>
            {goals.map((candidate, index) => (
              <option key={`${String(index)}:${candidate.name}`} value={candidate.name}>
                {candidate.name}
              </option>
            ))}
          </select>
        </span>
        <SegmentedControl
          label="Pages before the goal"
          value={String(depth)}
          options={DEPTH_OPTIONS}
          onChange={(value) => onChange({ ...state, depth: Number(value) })}
        />
      </div>
      <FlowFigure key={`${key}|${String(depth)}`} goal={goal} depth={depth} params={params} comparison={comparison} />
      <PathsResult key={`${key}|${String(depth)}|${comparison?.compare ?? ""}`} goal={goal} depth={depth} params={params} comparison={comparison} />
    </Panel>
  );
};
