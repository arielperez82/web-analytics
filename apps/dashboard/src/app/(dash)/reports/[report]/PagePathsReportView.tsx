"use client";

import Link from "next/link";

import { PagePathsTable } from "@/components/PagePathsTable";
import { hrefFor } from "@/lib/dashboard-state";
import { useDashboardState } from "@/lib/use-dashboard-state";

export const PagePathsReportView = () => {
  const { state, params, comparison } = useDashboardState();
  return (
    <>
      <p><Link href={hrefFor("/reports/pages", state)}>← Pages</Link></p>
      {state.filters.page !== undefined && <h1>{state.filters.page}</h1>}
      <div className="grid breakdowns">
        <PagePathsTable direction="previous" state={state} params={params} comparison={comparison} />
        <PagePathsTable direction="next" state={state} params={params} comparison={comparison} />
      </div>
    </>
  );
};
