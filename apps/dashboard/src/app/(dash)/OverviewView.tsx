"use client";

import { Fragment } from "react";

import { CampaignsTable } from "@/components/CampaignsTable";
import { EdgePagesTable } from "@/components/EdgePagesTable";
import { ConversionsPanel } from "@/components/ConversionsPanel";
import { Kpis } from "@/components/Kpis";
import { OverviewSpeed } from "@/components/OverviewSpeed";
import { RankedTable } from "@/components/RankedTable";
import { describeGoal, type Goal } from "@/lib/goals";
import { REPORTS, type Report } from "@/lib/reports";
import { useDashboardState } from "@/lib/use-dashboard-state";

export const OverviewView = ({ goals, goalErrors }: { goals: readonly Goal[]; goalErrors: readonly string[] }) => {
  const { state, update, params, comparison } = useDashboardState();
  const { page } = state.filters;
  const breakdown = (report: Report) => (
    <RankedTable key={report.slug} report={report} state={state} params={params} comparison={comparison} />
  );
  const campaigns = (
    <CampaignsTable key="campaigns" state={state} params={params} comparison={comparison} onChange={update} />
  );
  const edgePages = (["entry", "exit"] as const).map((edge) => (
    <EdgePagesTable key={edge} edge={edge} state={state} params={params} comparison={comparison} />
  ));
  return (
    <>
      {page !== undefined && (
        <>
          <h2 className="section">
            Page <code className="page-in-context">{page}</code>
          </h2>
          <p className="muted">
            Figures count the views of this page and the sessions that viewed it; the breakdowns below show those sessions.
          </p>
        </>
      )}
      <Kpis state={state} params={params} comparison={comparison} onChange={update} />
      {page !== undefined && (
        <>
          <h2 className="section">Paths through this page</h2>
          <div className="grid breakdowns">
            {(["previous", "next"] as const).map((edge) => (
              <EdgePagesTable key={edge} edge={edge} state={state} params={params} comparison={comparison} />
            ))}
          </div>
        </>
      )}
      {(goals.length > 0 || goalErrors.length > 0) && (
        <>
          <h2 className="section">Conversions</h2>
          {goalErrors.map((message) => (
            <p key={message} className="error">{message}</p>
          ))}
          <div className="grid">
            {goals.map((goal) => (
              <ConversionsPanel key={describeGoal(goal).key} goal={goal} params={params} comparison={comparison} />
            ))}
          </div>
        </>
      )}
      <h2 className="section">Breakdowns{page !== undefined && ` of the sessions that viewed ${page}`}</h2>
      <div className="grid breakdowns">
        {REPORTS.map((report) => {
          if (report.slug === "pages")
            return (
              <Fragment key={report.slug}>
                {breakdown(report)}
                {edgePages}
              </Fragment>
            );
          if (report.slug === "channels")
            return (
              <Fragment key={report.slug}>
                {breakdown(report)}
                {campaigns}
              </Fragment>
            );
          return breakdown(report);
        })}
        <OverviewSpeed state={state} params={params} comparison={comparison} />
      </div>
    </>
  );
};
