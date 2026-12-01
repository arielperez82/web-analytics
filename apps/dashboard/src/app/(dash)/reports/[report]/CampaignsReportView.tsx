"use client";

import Link from "next/link";
import { useState } from "react";

import { CampaignsTable } from "@/components/CampaignsTable";
import { hrefFor } from "@/lib/dashboard-state";
import { useDashboardState } from "@/lib/use-dashboard-state";

const PAGE_SIZE = 100;
const MAX_ROWS = 1000;

export const CampaignsReportView = () => {
  const { state, update, params, comparison } = useDashboardState();
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <>
      <p><Link href={hrefFor("/", state)}>← Overview</Link></p>
      <CampaignsTable
        state={state}
        params={params}
        comparison={comparison}
        onChange={update}
        limit={limit}
        detail
        onMore={limit < MAX_ROWS ? () => setLimit(limit + PAGE_SIZE) : undefined}
      />
    </>
  );
};
