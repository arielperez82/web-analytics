"use client";

import { Fragment } from "react";

import { CampaignsTable } from "@/components/CampaignsTable";
import { ConversionsPanel } from "@/components/ConversionsPanel";
import { Kpis } from "@/components/Kpis";
import { OverviewSpeed } from "@/components/OverviewSpeed";
import { RankedTable } from "@/components/RankedTable";
import { describeGoal, type Goal } from "@/lib/goals";
import { REPORTS, type Report } from "@/lib/reports";
import { useDashboardState } from "@/lib/use-dashboard-state";

export const OverviewView = ({ goals, goalErrors }: { goals: readonly Goal[]; goalErrors: readonly string[] }) => {
  const { state, update, params, comparison } = useDashboardState();
  const breakdown = (report: Report) => (
    <RankedTable key={report.slug} report={report} state={state} params={params} comparison={comparison} />
  );
  const campaigns = (
    <CampaignsTable key="campaigns" state={state} params={params} comparison={comparison} onChange={update} />
  );
  return (
    <>
      <Kpis state={state} params={params} comparison={comparison} onChange={update} />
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
      <h2 className="section">Breakdowns</h2>
      <div className="grid breakdowns">
        {REPORTS.map((report) =>
          report.slug === "channels" ? (
            <Fragment key={report.slug}>
              {breakdown(report)}
              {campaigns}
            </Fragment>
          ) : (
            breakdown(report)
          ),
        )}
        <OverviewSpeed state={state} params={params} comparison={comparison} />
      </div>
    </>
  );
};
