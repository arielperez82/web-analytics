"use client";

import { Fragment } from "react";

import { CampaignsTable } from "@/components/CampaignsTable";
import { EdgePagesTable } from "@/components/EdgePagesTable";
import { ConversionsPanel } from "@/components/ConversionsPanel";
import { Kpis } from "@/components/Kpis";
import { OverviewSpeed } from "@/components/OverviewSpeed";
import { RankedTable } from "@/components/RankedTable";
import { describeGoal } from "@/lib/goals";
import { useProject } from "@/lib/project-scope";
import { REPORTS, type Report } from "@/lib/reports";
import { useDashboardState } from "@/lib/use-dashboard-state";

export const OverviewView = () => {
  const { goals, goalErrors } = useProject();
  const { state, update, params, comparison } = useDashboardState();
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
