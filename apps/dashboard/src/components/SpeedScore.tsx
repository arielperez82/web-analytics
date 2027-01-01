"use client";

import { useRef } from "react";

import { xLabels,yTicks } from "@/lib/chart-axis";
import type { CompareChoice } from "@/lib/compare-window";
import { formatNumber } from "@/lib/format";
import { effectiveGrain } from "@/lib/grain";
import { readScores, readSeries } from "@/lib/speed-score";
import type { QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";
import type { TrendPoint } from "@/lib/use-series";

import { LineChart } from "./LineChart";
import { ScoreCard } from "./ScoreCard";
import { Panel, Status } from "./ui";
import { vitalsScope } from "./vitals";

const DEVICE_CLASSES = [
  { factor: "all", label: "All visitors" },
  { factor: "mobile", label: "Mobile" },
  { factor: "desktop", label: "Desktop" },
] as const;

export const ScoreByDevice = ({
  scope,
  against,
}: {
  scope: Readonly<Record<string, string | undefined>>;
  against: CompareChoice | undefined;
}) => {
  const feed = useEndpoint<unknown>("web_vitals_score", scope);
  const rows = readScores(feed.data);
  return (
    <Panel title="Speed score">
      <Status loading={feed.loading} refreshing={feed.refreshing} error={feed.error} unsupported={feed.unsupported} stale={feed.data !== undefined} empty={false} onRetry={feed.retry} />
      <div className="cards" role="group" aria-label="Speed score by device">
        <div className="cards-row">
          {DEVICE_CLASSES.map(({ factor, label }) => (
            <ScoreCard key={factor} label={label} row={rows.find((row) => row.form_factor === factor)} against={against} />
          ))}
        </div>
      </div>
    </Panel>
  );
};

export const ScoreTrend = ({ params }: { params: QueryParams }) => {
  const grain = effectiveGrain({ grain: undefined, params });
  const feed = useEndpoint<unknown>("web_vitals_score_series", { ...vitalsScope(params), grain });
  const frame = useRef<HTMLDivElement>(null);
  const rows = readSeries(feed.data);
  const points: readonly TrendPoint[] = rows.map((row) => ({ label: row.label, current: row.score, previousLabel: null, previous: null }));
  const ticks = yTicks(points.flatMap((point) => (point.current === null ? [] : [point.current])));
  return (
    <Panel title={`Speed score per ${grain}`}>
      <Status loading={false} error={feed.error} unsupported={feed.unsupported} stale={feed.data !== undefined} empty={false} onRetry={feed.retry} />
      <div className="chart-frame" ref={frame}>
        <div className="y-axis" role="group" aria-label="Chart y axis">
          {ticks.map((tick) => (
            <span key={tick.percent} style={{ bottom: `${tick.percent}%` }}>
              {formatNumber(tick.value)}
            </span>
          ))}
        </div>
        <div className="chart-body">
          <div className="chart" role="group" aria-label="Speed score chart">
            <div className="chart-status">
              <Status loading={feed.loading} refreshing={feed.refreshing} empty={rows.length === 0 && feed.error === undefined && feed.unsupported === undefined} />
            </div>
            <LineChart points={points} gridlines={ticks.map((tick) => tick.percent)} selected={undefined} drillable={false} onDrill={() => undefined} />
          </div>
          <div className="x-axis" role="group" aria-label="Chart x axis">
            {xLabels(points.map((point) => point.label), grain).map((text, index) => (
              <span key={index}>{text}</span>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  );
};
