"use client";

import { useState } from "react";

import { SegmentedControl, type SegmentedOption } from "@/ds/SegmentedControl";
import { DEFAULT_PATH_DEPTH, MAX_PATH_DEPTH } from "@/lib/conversion-paths";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { isPathRow, PathList, PathSteps } from "./PathList";
import { Panel, Status } from "./ui";

const PAGE_SIZE = 10;
const MAX_ROWS = 1000;
const ANCHOR = "This page";

const DIRECTIONS = {
  to: {
    endpoint: "paths_to_page",
    title: "Paths to this page",
    depthLabel: "Pages before this page",
    anchorAt: "end",
    caption: "Each session that viewed this page, once: the pages it took before its first view of it.",
  },
  from: {
    endpoint: "paths_from_page",
    title: "Paths from this page",
    depthLabel: "Pages after this page",
    anchorAt: "start",
    caption: "Each session that viewed this page, once: the pages it went on to after its last view of it.",
  },
} as const;

const DEPTH_OPTIONS: readonly SegmentedOption<string>[] = Array.from({ length: MAX_PATH_DEPTH }, (_, index) => ({
  value: String(index + 1),
  label: String(index + 1),
}));

type PageJourneysProps = {
  readonly direction: keyof typeof DIRECTIONS;
  readonly page: string;
  readonly params: QueryParams;
  readonly comparison?: ComparisonParams;
};

const Journeys = ({ direction, page, params, comparison, depth }: PageJourneysProps & { readonly depth: number }) => {
  const spec = DIRECTIONS[direction];
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { data, loading, error, refreshing, retry } = useEndpoint<unknown>(spec.endpoint, {
    ...params,
    ...comparison,
    pathname: page,
    depth: String(depth),
    limit: String(limit),
    include_previous_period: comparison === undefined ? undefined : "true",
  });
  const rows = (data ?? []).filter(isPathRow);
  return (
    <>
      <Status loading={loading} refreshing={refreshing} error={error} stale={data !== undefined} empty={data?.length === 0} onRetry={retry} />
      {rows.length > 0 && (
        <PathList rows={rows} label={spec.title} comparison={comparison} stepsOf={(row) => <PathSteps steps={row.steps} anchor={ANCHOR} anchorAt={spec.anchorAt} />} />
      )}
      {rows.length >= limit && limit < MAX_ROWS && (
        <button type="button" onClick={() => setLimit((current) => Math.min(current + PAGE_SIZE, MAX_ROWS))}>
          Show more
        </button>
      )}
    </>
  );
};

export const PageJourneys = (props: PageJourneysProps) => {
  const spec = DIRECTIONS[props.direction];
  const [depth, setDepth] = useState(DEFAULT_PATH_DEPTH);
  return (
    <Panel title={spec.title}>
      <p className="muted">{spec.caption}</p>
      <div className="path-controls">
        <SegmentedControl label={spec.depthLabel} value={String(depth)} options={DEPTH_OPTIONS} onChange={(value) => setDepth(Number(value))} />
      </div>
      <Journeys key={`${props.page}|${String(depth)}|${props.comparison?.compare ?? ""}`} {...props} depth={depth} />
    </Panel>
  );
};
