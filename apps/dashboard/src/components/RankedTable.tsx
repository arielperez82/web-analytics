"use client";

import Link from "next/link";

import { type DashboardState,hrefFor } from "@/lib/dashboard-state";
import { comparisonTitle, comparisonWords } from "@/lib/comparison-words";
import type { Report } from "@/lib/reports";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { changeOf, RowLabel } from "./ranked-cells";
import { fmt, Panel, type Row,Status } from "./ui";

export const RankedTable = ({
  report,
  state,
  params,
  comparison,
  limit = 10,
  detail = false,
  seeAll = true,
  onMore,
}: {
  report: Report;
  state: DashboardState;
  params: QueryParams;
  comparison?: ComparisonParams;
  limit?: number;
  detail?: boolean;
  seeAll?: boolean;
  onMore?: () => void;
}) => {
  const comparing = comparison !== undefined;
  const { data, loading, error, unsupported, refreshing, retry } = useEndpoint<Row>(report.endpoint, {
    ...params,
    ...comparison,
    limit: String(limit),
    include_previous_period: comparing ? "true" : undefined,
  });
  const rows = data ?? [];
  return (
    <Panel title={report.heading}>
      <Status
        loading={loading}
        refreshing={refreshing}
        error={error}
        unsupported={unsupported}
        stale={data !== undefined}
        empty={data?.length === 0}
        onRetry={retry}
      />
      <table>
        <thead>
          <tr><th>{report.heading}</th><th className="num">Sessions</th><th className="num">Hits</th>{comparison !== undefined && <th className="num">vs {comparisonWords(comparison.compare)}</th>}</tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const label = String(row[report.labelKey] ?? "");
            return (
              <tr key={label}>
                <td className="label">
                  <span className="bar" style={{ width: `${Number(row.bar_percent ?? 0)}%` }} />
                  {comparing && <span className="bar ghost" aria-hidden="true" style={{ width: `${Number(row.previous_bar_percent ?? 0)}%` }} />}
                  {report.slug === "pages" ? (
                    <Link href={hrefFor("/reports/paths", { ...state, page: label })}><RowLabel value={label} /></Link>
                  ) : (
                    <RowLabel value={label || "(direct)"} />
                  )}
                  {comparison !== undefined && <span className="ds-sr">{comparisonTitle(comparison.compare)}: {fmt(row.previous_sessions)} sessions</span>}
                </td>
                <td className="num">{fmt(row.sessions)}</td>
                <td className="num muted">{fmt(row.hits)}</td>
                {comparison !== undefined && <td className="num change">{changeOf(row, comparison.compare)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      {onMore && rows.length >= limit && <button onClick={onMore}>Show more</button>}
      {!detail && seeAll && <Link className="see-all" href={hrefFor(`/reports/${report.slug}`, state)}>See all</Link>}
    </Panel>
  );
};
