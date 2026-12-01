"use client";

import Link from "next/link";
import { useState } from "react";

import { EdgePagesTable } from "@/components/EdgePagesTable";
import { hrefFor } from "@/lib/dashboard-state";
import { useDashboardState } from "@/lib/use-dashboard-state";

const PAGE_SIZE = 100;
const MAX_ROWS = 1000;

export const EdgePagesReportView = ({ edge }: { edge: "entry" | "exit" }) => {
  const { state, params, comparison } = useDashboardState();
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <>
      <p><Link href={hrefFor("/", state)}>← Overview</Link></p>
      <EdgePagesTable
        edge={edge}
        state={state}
        params={params}
        comparison={comparison}
        limit={limit}
        detail
        onMore={limit < MAX_ROWS ? () => setLimit(limit + PAGE_SIZE) : undefined}
      />
    </>
  );
};
