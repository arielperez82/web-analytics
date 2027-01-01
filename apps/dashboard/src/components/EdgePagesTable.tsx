"use client";

import Link from "next/link";

import { comparisonTitle, comparisonWords } from "@/lib/comparison-words";
import { type DashboardState, hrefFor } from "@/lib/dashboard-state";
import { formatPercent, spokenSignedPoints } from "@/lib/format";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { ChangeBadge } from "./ChangeBadge";
import { changeOf, PointsChangeBadge, RowLabel } from "./ranked-cells";
import { fmt, Panel, type Row, Status } from "./ui";

export type Edge = "entry" | "exit" | "next" | "previous";

type EdgeSpec = {
  readonly endpoint: string;
  readonly slug: string;
  readonly heading: string;
  readonly label: string;
  readonly count: string;
  readonly rate: string;
  readonly rateKey: string;
  readonly share?: { readonly label: string; readonly key: string };
};

const EDGES: Readonly<Record<Edge, EdgeSpec>> = {
  entry: {
    endpoint: "entry_pages", slug: "entry-pages", heading: "Entry pages", label: "Entry page", count: "Sessions", rate: "Bounce rate", rateKey: "bounce_rate",
    share: { label: "Landing share", key: "landing_share" },
  },
  exit: { endpoint: "exit_pages", slug: "exit-pages", heading: "Exit pages", label: "Exit page", count: "Exits", rate: "Exit rate", rateKey: "exit_rate" },
  next: { endpoint: "next_pages", slug: "paths", heading: "Next pages", label: "Next page", count: "Sessions", rate: "Share", rateKey: "share" },
  previous: { endpoint: "previous_pages", slug: "paths", heading: "Previous pages", label: "Previous page", count: "Sessions", rate: "Share", rateKey: "share" },
};

const percentOf = (value: unknown) => (value === null || value === undefined ? NO_RATE : formatPercent(Number(value)));

const FOLLOWS_A_PAGE: readonly Edge[] = ["next", "previous"];

const NO_RATE = "–";

export const EdgePagesTable = ({
  edge,
  state,
  params,
  comparison,
  limit = 10,
  detail = false,
  onMore,
}: {
  edge: Edge;
  state: DashboardState;
  params: QueryParams;
  comparison?: ComparisonParams;
  limit?: number;
  detail?: boolean;
  onMore?: () => void;
}) => {
  const spec = EDGES[edge];
  const comparing = comparison !== undefined;
  const { data, loading, error, unsupported, refreshing, retry } = useEndpoint<Row>(spec.endpoint, {
    ...params,
    ...comparison,
    limit: String(limit),
    pathname: FOLLOWS_A_PAGE.includes(edge) ? state.page : undefined,
    include_previous_period: comparing ? "true" : undefined,
  });
  const rows = data ?? [];
  const pointsChange = (row: Row, key: string, higherIsBetter: boolean) => {
    const change = row[`${key}_change`];
    if (comparison === undefined || change === null || change === undefined) return null;
    if (FOLLOWS_A_PAGE.includes(edge)) return <PointsChangeBadge change={Number(change)} />;
    return <ChangeBadge change={Number(change)} higherIsBetter={higherIsBetter} amount={spokenSignedPoints} against={comparison.compare} />;
  };
  return (
    <Panel title={spec.heading}>
      <Status loading={loading} refreshing={refreshing} error={error} unsupported={unsupported} stale={data !== undefined} empty={data?.length === 0} onRetry={retry} />
      <div className="table-scroll">
        <table className="edge-pages">
          <thead>
            <tr>
              <th>{spec.label}</th>
              <th className="num">{spec.count}</th>
              {spec.share && <th className="num">{spec.share.label}</th>}
              <th className="num">{spec.rate}</th>
              {comparison !== undefined && <th className="num">vs {comparisonWords(comparison.compare)}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const pathname = String(row.pathname ?? "");
              return (
                <tr key={pathname}>
                  <td className="label">
                    <span className="bar" style={{ width: `${Number(row.bar_percent ?? 0)}%` }} />
                    {comparing && <span className="bar ghost" aria-hidden="true" style={{ width: `${Number(row.previous_bar_percent ?? 0)}%` }} />}
                    <RowLabel value={pathname} />
                    {comparison !== undefined && <span className="ds-sr">{comparisonTitle(comparison.compare)}: {fmt(row.previous_sessions)} {spec.count.toLowerCase()}</span>}
                  </td>
                  <td className="num">{fmt(row.sessions)}</td>
                  {spec.share && (
                    <td className="num rate">
                      {percentOf(row[`${spec.share.key}_percent`])}
                      {pointsChange(row, spec.share.key, true)}
                    </td>
                  )}
                  <td className="num rate">
                    {percentOf(row[`${spec.rateKey}_percent`])}
                    {pointsChange(row, spec.rateKey, false)}
                  </td>
                  {comparison !== undefined && <td className="num change">{changeOf(row, comparison.compare)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {onMore && rows.length >= limit && <button onClick={onMore}>Show more</button>}
      {!detail && spec.slug !== undefined && <Link className="see-all" href={hrefFor(`/reports/${spec.slug}`, state)}>See all</Link>}
    </Panel>
  );
};
