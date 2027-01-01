"use client";

import Link from "next/link";

import { type DashboardState, hrefFor } from "@/lib/dashboard-state";
import { spokenSignedNumber, spokenSignedPoints, formatPercent } from "@/lib/format";
import { describeFunnelStep, type FunnelStep, funnelStepsParam, parseFunnelSteps } from "@/lib/funnel-steps";
import { useEndpoint } from "@/lib/use-endpoint";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";

import { ChangeBadge } from "./ChangeBadge";
import { FunnelBuilder } from "./FunnelBuilder";
import { RowLabel } from "./ranked-cells";
import { fmt, Panel, type Row, Status } from "./ui";

const TITLE = "Sessions reaching each step";

const EXAMPLE_STEPS: readonly FunnelStep[] = [{ path: "/" }, { path: "/pricing" }, { event: "signup" }];

type FunnelOutcomeProps = {
  readonly state: DashboardState;
  readonly params: QueryParams;
  readonly comparison?: ComparisonParams;
};

type FunnelReportProps = FunnelOutcomeProps & { readonly onChange: (next: DashboardState) => void };

const isNumber = (value: Row[string] | undefined): value is number => typeof value === "number";

const StepChange = ({ row, first, comparison }: { row: Row; first: boolean; comparison: ComparisonParams }) => {
  if (first)
    return isNumber(row.sessions_change) ? (
      <ChangeBadge
        change={row.sessions_change}
        percent={isNumber(row.sessions_growth_percent) ? row.sessions_growth_percent : null}
        higherIsBetter
        amount={spokenSignedNumber}
        against={comparison.compare}
      />
    ) : null;
  return isNumber(row.percent_of_start_change) ? (
    <ChangeBadge change={row.percent_of_start_change} higherIsBetter amount={spokenSignedPoints} against={comparison.compare} />
  ) : null;
};

const FunnelSteps = ({ steps, rows, comparison }: { steps: readonly FunnelStep[]; rows: readonly Row[]; comparison?: ComparisonParams }) => (
  <ol className="funnel" aria-label="Funnel steps">
    {rows.map((row, index) => {
      const step = steps[index];
      return (
        <li key={String(row.step)}>
          <div className="funnel-track" aria-hidden="true">
            <div className="funnel-bar" data-bar style={{ height: `${String(row.bar_percent ?? 0)}%` }} />
          </div>
          <span className="funnel-label">{step === undefined ? "—" : <RowLabel value={describeFunnelStep(step)} />}</span>
          <strong className="num">{fmt(row.sessions)}</strong>
          {index > 0 && (
            <>
              {isNumber(row.percent_of_start) && <small>{formatPercent(row.percent_of_start)} of start</small>}
              <small>{fmt(row.dropped_sessions)} dropped</small>
            </>
          )}
          {comparison !== undefined && <StepChange row={row} first={index === 0} comparison={comparison} />}
        </li>
      );
    })}
  </ol>
);

const FunnelResult = ({ steps, params, comparison }: { steps: readonly FunnelStep[]; params: QueryParams; comparison?: ComparisonParams }) => {
  const { data, loading, error, unsupported, refreshing, retry } = useEndpoint<Row>("funnel", {
    ...params,
    ...comparison,
    steps: funnelStepsParam(steps),
    include_previous_period: comparison !== undefined ? "true" : undefined,
  });
  const rows = data ?? [];
  const start = rows[0];
  const nobodyStarted = start?.sessions === 0;
  return (
    <Panel title={TITLE}>
      <Status loading={loading} refreshing={refreshing} error={error} unsupported={unsupported} stale={data !== undefined} empty={data?.length === 0} onRetry={retry} />
      {nobodyStarted ? (
        <p className="muted">
          No sessions reached the first step in this range. Try a wider range or fewer filters.{" "}
          {comparison !== undefined && <StepChange row={start} first comparison={comparison} />}
        </p>
      ) : (
        rows.length > 0 && <FunnelSteps steps={steps} rows={rows} comparison={comparison} />
      )}
    </Panel>
  );
};

const FunnelOutcome = ({ state, params, comparison }: FunnelOutcomeProps) => {
  if (state.steps === undefined)
    return (
      <Panel title={TITLE}>
        <p className="muted">
          A funnel counts the sessions that reach each step in order. Build one above, or{" "}
          <Link href={hrefFor("/funnels", { ...state, steps: funnelStepsParam(EXAMPLE_STEPS) })}>open an example funnel</Link>.
        </p>
      </Panel>
    );
  const steps = parseFunnelSteps(state.steps);
  if (typeof steps === "string")
    return (
      <Panel title={TITLE}>
        <div className="state" role="alert">
          <p className="error">These funnel steps cannot be shown: {steps}.</p>
        </div>
      </Panel>
    );
  return <FunnelResult key={`${funnelStepsParam(steps)}|${comparison?.compare ?? ""}`} steps={steps} params={params} comparison={comparison} />;
};

export const FunnelReport = ({ onChange, ...outcome }: FunnelReportProps) => (
  <>
    <FunnelBuilder state={outcome.state} scope={{ tenant_id: outcome.params.tenant_id, domain: outcome.params.domain }} onChange={onChange} />
    <FunnelOutcome {...outcome} />
  </>
);
