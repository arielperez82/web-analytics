"use client";

import { useState } from "react";

import type { DashboardState } from "@/lib/dashboard-state";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";

import { EdgePagesTable } from "./EdgePagesTable";
import { Panel } from "./ui";

const HEADINGS = { next: "Next pages", previous: "Previous pages" } as const;

const PAGE_SIZE = 100;
const MAX_ROWS = 1000;

type Direction = "next" | "previous";

type PagePathsTableProps = {
  direction: Direction;
  state: DashboardState;
  params: QueryParams;
  comparison?: ComparisonParams;
};

const PagedEdgePages = ({ direction, state, params, comparison }: PagePathsTableProps) => {
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <EdgePagesTable
      edge={direction}
      state={state}
      params={params}
      comparison={comparison}
      limit={limit}
      detail
      onMore={limit < MAX_ROWS ? () => setLimit((current) => Math.min(current + PAGE_SIZE, MAX_ROWS)) : undefined}
    />
  );
};

export const PagePathsTable = (props: PagePathsTableProps) =>
  props.state.filters.page === undefined ? (
    <Panel title={HEADINGS[props.direction]}>
      <p className="muted">Choose a page from the Pages report to see where visitors go next and where they came from.</p>
    </Panel>
  ) : (
    <PagedEdgePages key={props.state.filters.page} {...props} />
  );
