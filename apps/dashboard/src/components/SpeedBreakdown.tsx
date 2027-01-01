"use client";

import { Badge } from "@/ds/Badge";
import { formatNumber } from "@/lib/format";
import { bandTone, bandWord, readBreakdown } from "@/lib/speed-score";
import { useEndpoint } from "@/lib/use-endpoint";

import { fmt, Panel, Status } from "./ui";

export const MIN_MEASUREMENTS = 3;

export const SCORE_DIMENSIONS = [
  { dimension: "route", title: "Routes, worst first", column: "Route" },
  { dimension: "page", title: "Pages, worst first", column: "Page" },
  { dimension: "device", title: "Devices, worst first", column: "Device" },
  { dimension: "browser", title: "Browsers, worst first", column: "Browser" },
  { dimension: "country", title: "Countries, worst first", column: "Country" },
] as const;

export const ScoreBreakdown = ({
  scope,
  dimension,
  title,
  column,
}: {
  scope: Readonly<Record<string, string | undefined>>;
} & (typeof SCORE_DIMENSIONS)[number]) => {
  const feed = useEndpoint<unknown>("web_vitals_score_breakdown", {
    ...scope,
    dimension,
    min_measurements: String(MIN_MEASUREMENTS),
    limit: "10",
  });
  const rows = readBreakdown(feed.data);
  return (
    <Panel title={title}>
      <Status
        loading={feed.loading}
        refreshing={feed.refreshing}
        error={feed.error}
        unsupported={feed.unsupported}
        stale={feed.data !== undefined}
        empty={feed.data?.length === 0}
        onRetry={feed.retry}
      />
      <table>
        <thead>
          <tr>
            <th>{column}</th>
            <th className="num">Score</th>
            <th className="num">Measurements</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td>{fmt(row.label)}</td>
              <td className="num">
                {row.score === null ? (
                  <>
                    <span aria-hidden="true">—</span>
                    <span className="ds-sr">Too few metrics measured</span>
                  </>
                ) : (
                  <Badge tone={bandTone(row.band) ?? "neutral"}>
                    {formatNumber(row.score)}
                    <span className="ds-sr">{bandWord(row.band)}</span>
                  </Badge>
                )}
              </td>
              <td className="num">{formatNumber(row.measurements)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <small className="footnote">A metric counts once it has at least {MIN_MEASUREMENTS} measurements here.</small>
    </Panel>
  );
};
