"use client";

import Link from "next/link";

import { Badge } from "@/ds/Badge";
import { comparisonTitle, comparisonWords } from "@/lib/comparison-words";
import { type DashboardState, hrefFor } from "@/lib/dashboard-state";
import { formatPercent, spokenSignedPoints } from "@/lib/format";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { ChangeBadge } from "./ChangeBadge";
import { changeOf, RowLabel } from "./ranked-cells";
import { fmt, Panel, type Row, Status } from "./ui";

export type Edge = "entry" | "exit" | "next" | "previous";

const EDGES = {
  entry: { endpoint: "entry_pages", slug: "entry-pages", heading: "Entry pages", label: "Entry page", count: "Sessions", rate: "Bounce rate", rateKey: "bounce_rate" },
  exit: { endpoint: "exit_pages", slug: "exit-pages", heading: "Exit pages", label: "Exit page", count: "Exits", rate: "Exit rate", rateKey: "exit_rate" },
  next: { endpoint: "next_pages", slug: undefined, heading: "Next pages", label: "Next page", count: "Sessions", rate: "Share", rateKey: "share" },
  previous: { endpoint: "previous_pages", slug: undefined, heading: "Previous pages", label: "Previous page", count: "Sessions", rate: "Share", rateKey: "share" },
} as const;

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
  const { data, loading, error, refreshing, retry } = useEndpoint<Row>(spec.endpoint, {
    ...params,
    ...comparison,
    limit: String(limit),
    pathname: FOLLOWS_A_PAGE.includes(edge) ? state.page : undefined,
    include_previous_period: comparing ? "true" : undefined,
  });
  const rows = data ?? [];
  const rateChange = (row: Row) => {
    const change = row[`${spec.rateKey}_change`];
    if (comparison === undefined || change === null || change === undefined) return null;
    if (FOLLOWS_A_PAGE.includes(edge)) {
      const { text, spoken } = spokenSignedPoints(Number(change));
      return (
        <Badge tone="neutral" arrow={Number(change) > 0 ? "up" : Number(change) < 0 ? "down" : "flat"}>
          <span aria-hidden="true">{text}</span>
          <span className="ds-sr">{spoken}</span>
        </Badge>
      );
    }
    return <ChangeBadge change={Number(change)} higherIsBetter={false} amount={spokenSignedPoints} against={comparison.compare} />;
  };
  return (
    <Panel title={spec.heading}>
      <Status loading={loading} refreshing={refreshing} error={error} stale={data !== undefined} empty={data?.length === 0} onRetry={retry} />
      <div className="table-scroll">
        <table className="edge-pages">
          <thead>
            <tr>
              <th>{spec.label}</th>
              <th className="num">{spec.count}</th>
              <th className="num">{spec.rate}</th>
              {comparison !== undefined && <th className="num">vs {comparisonWords(comparison.compare)}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const pathname = String(row.pathname ?? "");
              const rate = row[`${spec.rateKey}_percent`];
              return (
                <tr key={pathname}>
                  <td className="label">
                    <span className="bar" style={{ width: `${Number(row.bar_percent ?? 0)}%` }} />
                    {comparing && <span className="bar ghost" aria-hidden="true" style={{ width: `${Number(row.previous_bar_percent ?? 0)}%` }} />}
                    <RowLabel value={pathname} />
                    {comparison !== undefined && <span className="ds-sr">{comparisonTitle(comparison.compare)}: {fmt(row.previous_sessions)} {spec.count.toLowerCase()}</span>}
                  </td>
                  <td className="num">{fmt(row.sessions)}</td>
                  <td className="num rate">
                    {rate === null || rate === undefined ? NO_RATE : formatPercent(Number(rate))}
                    {rateChange(row)}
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
