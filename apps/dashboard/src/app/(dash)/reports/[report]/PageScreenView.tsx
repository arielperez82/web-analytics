"use client";

import Link from "next/link";
import { Fragment } from "react";

import { CampaignsTable } from "@/components/CampaignsTable";
import { Kpis } from "@/components/Kpis";
import { OverviewSpeed } from "@/components/OverviewSpeed";
import { PageJourneys } from "@/components/PageJourneys";
import { PagePathsTable } from "@/components/PagePathsTable";
import { RankedTable } from "@/components/RankedTable";
import { type DashboardState, hrefFor, withoutPage } from "@/lib/dashboard-state";
import { REPORTS } from "@/lib/reports";
import { type ComparisonParams, type QueryParams, useDashboardState } from "@/lib/use-dashboard-state";

const BREAKDOWNS: readonly string[] = ["sources", "channels", "locations", "devices"];

type PageScreenProps = {
  readonly page: string;
  readonly state: DashboardState;
  readonly update: (next: DashboardState) => void;
  readonly params: QueryParams;
  readonly comparison?: ComparisonParams;
};

const PageScreen = ({ page, state, update, params, comparison }: PageScreenProps) => {
  const pageParams = { ...params, page };
  return (
    <>
      <Kpis state={state} params={pageParams} comparison={comparison} onChange={update} />
      <h2 className="section">Breakdowns of the sessions that viewed this page</h2>
      <div className="grid breakdowns">
        {REPORTS.filter((report) => BREAKDOWNS.includes(report.slug)).map((report) => (
          <Fragment key={report.slug}>
            <RankedTable report={report} state={state} params={pageParams} comparison={comparison} seeAll={false} />
            {report.slug === "channels" && (
              <CampaignsTable state={state} params={pageParams} comparison={comparison} onChange={update} seeAll={false} />
            )}
          </Fragment>
        ))}
        <OverviewSpeed state={state} params={pageParams} comparison={comparison} seeAll={false} />
      </div>
      <h2 className="section">Paths</h2>
      <div className="grid breakdowns">
        <PageJourneys direction="to" page={page} params={pageParams} comparison={comparison} />
        <PageJourneys direction="from" page={page} params={pageParams} comparison={comparison} />
        <PagePathsTable direction="previous" state={state} params={pageParams} comparison={comparison} />
        <PagePathsTable direction="next" state={state} params={pageParams} comparison={comparison} />
      </div>
    </>
  );
};

export const PageScreenView = () => {
  const { state, update, params, comparison } = useDashboardState();
  return (
    <>
      <p><Link href={hrefFor("/reports/pages", withoutPage(state))}>← Pages</Link></p>
      {state.page === undefined ? (
        <p className="muted">Choose a page from the Pages report to see its figures, where its visitors came from and where they went.</p>
      ) : (
        <PageScreen page={state.page} state={state} update={update} params={params} comparison={comparison} />
      )}
    </>
  );
};
