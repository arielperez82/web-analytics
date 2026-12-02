"use client";

import type { DashboardState } from "@/lib/dashboard-state";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";

import { EdgePagesTable } from "./EdgePagesTable";
import { Panel } from "./ui";

const HEADINGS = { next: "Next pages", previous: "Previous pages" } as const;

export const PagePathsTable = ({
  direction,
  state,
  params,
  comparison,
}: {
  direction: "next" | "previous";
  state: DashboardState;
  params: QueryParams;
  comparison?: ComparisonParams;
}) =>
  state.page === undefined ? (
    <Panel title={HEADINGS[direction]}>
      <p className="muted">Choose a page from the Pages report to see where visitors go next and where they came from.</p>
    </Panel>
  ) : (
    <EdgePagesTable edge={direction} state={state} params={params} comparison={comparison} detail />
  );
