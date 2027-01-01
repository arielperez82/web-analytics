"use client";

import { useRef, useState } from "react";

import { KpiCard } from "@/ds/KpiCard";
import { SegmentedControl } from "@/ds/SegmentedControl";
import { Sparkline } from "@/ds/Sparkline";
import { xLabels, yTicks } from "@/lib/chart-axis";
import type { CompareChoice } from "@/lib/compare-window";
import { comparisonTitle } from "@/lib/comparison-words";
import {
  type DashboardState,
  drillDay,
  type Grain,
} from "@/lib/dashboard-state";
import { deltaOf } from "@/lib/delta";
import {
  APPROXIMATE_COUNT_NOTE,
  formatNumber,
  formatPercent,
  formatSeconds,
  type Spoken,
  spokenChange,
  spokenSignedNumber,
  spokenSignedPercent,
  spokenSignedPoints,
  spokenSignedSeconds,
} from "@/lib/format";
import { effectiveGrain, hourAvailable, hourBucket, isExactWindow } from "@/lib/grain";
import { PAGE_TRENDS } from "@/lib/metrics";
import { readScore } from "@/lib/speed-score";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";
import { type Trend, type TrendPoint, useSeries } from "@/lib/use-series";

import { deltaOfGrowth,type Growth } from "./growth";
import { LineChart } from "./LineChart";
import { ScoreCard } from "./ScoreCard";
import { Panel, type Row, Status } from "./ui";
import { vitalsScope } from "./vitals";

const CHARTED: readonly {
  readonly key: Trend;
  readonly label: string;
  readonly format: (value: number) => string;
}[] = [
  { key: "sessions", label: "Sessions", format: formatNumber },
  { key: "known", label: "Known visitors", format: formatNumber },
  { key: "anonymous", label: "Anonymous visitors", format: formatNumber },
  { key: "pageviews", label: "Pageviews", format: formatNumber },
  { key: "avg_session", label: "Session duration", format: formatSeconds },
  { key: "bounce_rate", label: "Bounce rate", format: formatPercent },
  { key: "landing_share", label: "Landing share", format: formatPercent },
  { key: "entry_rate", label: "Entry rate", format: formatPercent },
  { key: "exit_rate", label: "Exit rate", format: formatPercent },
];

const isPageTrend = (trend: Trend): boolean => PAGE_TRENDS.some((pageTrend) => pageTrend === trend);

const NO_FIGURE = "—";

const PAGE_CAPTIONS = {
  sessions: "Sessions that viewed this page",
  pageviews: "Views of this page",
  bounce: "Of the sessions that started on this page, the share that viewed one page and did nothing else",
  exit: "Of the sessions that viewed this page, the share that ended on it",
} as const;

const GRAINS: readonly { readonly key: Grain; readonly label: string }[] = [
  { key: "day", label: "Day" },
  { key: "hour", label: "Hour" },
];

const field = (row: Row | undefined, key: string): number =>
  Number(row?.[key] ?? 0);

const rateFigure = (row: Row | undefined, key: string): string =>
  row !== undefined && row[key] === null ? NO_FIGURE : formatPercent(field(row, key));

/** A figure the workspace cannot give is unknown, which is not the same as none. */
const known = (unsupported: string | undefined, figure: string): string => (unsupported === undefined ? figure : NO_FIGURE);

type CardContent = {
  readonly label: string;
  readonly value: string;
  readonly growth?: Growth;
  readonly approximate?: boolean;
  readonly caption?: string;
  readonly note?: string;
  readonly trend?: readonly TrendPoint[];
};

const growthOf = ({
  row,
  key,
  format,
  higherIsBetter = true,
  against,
}: {
  readonly row: Row | undefined;
  readonly key: string;
  readonly format: (value: number) => Spoken;
  readonly higherIsBetter?: boolean;
  readonly against: CompareChoice;
}): Growth => {
  if (row?.[`${key}_change`] == null || row[`${key}_growth_percent`] == null) return "no-previous-data";
  const change = field(row, `${key}_change`);
  const { text, spoken } = spokenChange({
    amount: format(change),
    percent: spokenSignedPercent(field(row, `${key}_growth_percent`)),
  });
  return {
    text,
    spoken,
    delta: deltaOf({ change, higherIsBetter }),
    against,
  };
};

const cardProps = ({ label, value, growth, approximate = false, caption, note, trend }: CardContent) => ({
  label,
  value,
  delta: deltaOfGrowth(growth),
  tips: [caption, note, approximate ? APPROXIMATE_COUNT_NOTE : undefined].filter(
    (tip): tip is string => tip !== undefined,
  ),
  trend: trend === undefined ? undefined : <Sparkline points={trend} />,
});

const SelectableCard = ({
  selected,
  onSelect,
  ...content
}: CardContent & { readonly selected: boolean; readonly onSelect: () => void }) => (
  <KpiCard {...cardProps(content)} selected={selected} onSelect={onSelect} />
);

const DEFAULT_CHART = { label: "Sessions", format: formatNumber } as const;

export const Kpis = ({
  state,
  params,
  comparison,
  onChange,
}: {
  state: DashboardState;
  params: QueryParams;
  comparison?: ComparisonParams;
  onChange: (next: DashboardState) => void;
}) => {
  const [picked, setMetric] = useState<Trend>("sessions");
  const inContext = params.page !== undefined;
  const metric: Trend = isPageTrend(picked) && !inContext ? "sessions" : picked;
  const pageCaption = (caption: string) => (inContext ? caption : undefined);
  const chartPanel = useRef<HTMLElement>(null);
  const compared = { ...params, ...comparison };
  const countsFeed = useEndpoint<Row>("visitor_counts", compared);
  const engagementFeed = useEndpoint<Row>("engagement", compared);
  const growthFor = (figure: Omit<Parameters<typeof growthOf>[0], "against">) =>
    comparison === undefined ? undefined : growthOf({ ...figure, against: comparison.compare });
  const counts = countsFeed.data?.[0];
  const engagement = engagementFeed.data?.[0];
  const scoreFeed = useEndpoint<unknown>("web_vitals_score", vitalsScope(params, comparison));
  const score = readScore(scoreFeed.data);
  const figuresError = countsFeed.error ?? engagementFeed.error ?? scoreFeed.error;
  const missingFigures = [
    ["Visitors and sessions", countsFeed.unsupported],
    ["Pageviews and engagement", engagementFeed.unsupported],
    ["Speed score", scoreFeed.unsupported],
  ].flatMap(([name, why]) => (why === undefined ? [] : [`${name}: ${why}`]));
  const figuresStale = countsFeed.data !== undefined || engagementFeed.data !== undefined || scoreFeed.data !== undefined;
  const retryFigures = () => {
    if (countsFeed.error !== undefined) countsFeed.retry();
    if (engagementFeed.error !== undefined) engagementFeed.retry();
    if (scoreFeed.error !== undefined) scoreFeed.retry();
  };
  const scoreCard = <ScoreCard label="Speed score" row={score} against={comparison?.compare} />;
  const grain = effectiveGrain({ grain: state.grain, params });
  const hourly = grain === "hour";
  const bucket = hourBucket(params) ?? 1;
  const perHour = bucket === 1 ? "hour" : `${String(bucket)} hours`;
  const unit = hourly ? "hour" : "day";
  const { series, loading, error, unsupported, refreshing, retry } = useSeries({ ...params, ...comparison, grain });
  const retryChart = () => {
    chartPanel.current?.focus();
    retry();
  };
  const points = series?.[metric];
  const rows = points ?? [];
  const unavailable = series !== undefined && points === undefined;
  const ticks = yTicks(
    rows.flatMap((row) => [row.current, row.previous].filter((value): value is number => value !== null)),
  );
  const selected = "from" in state.range ? state.range.from : undefined;
  const { label, format } = CHARTED.find((option) => option.key === metric) ?? DEFAULT_CHART;
  const chartUnsupported = unsupported ?? (unavailable ? `${label} is not available from the server yet` : undefined);
  const grainOptions = GRAINS.map((option) => ({
    value: option.key,
    label: option.label,
    disabled: option.key === "hour" ? !hourAvailable(params) : isExactWindow(params),
  }));
  const setGrain = (key: Grain) => {
    if (key !== grain && grainOptions.find((option) => option.value === key)?.disabled === false)
      onChange({ ...state, grain: key });
  };
  const trendOf = (key: Trend) => ({ trend: series === undefined ? [] : series[key] });
  const pick = (key: Trend) => ({
    ...trendOf(key),
    selected: metric === key,
    onSelect: () => setMetric(key),
  });
  const bounce = (
    <SelectableCard
      label="Bounce rate"
      {...pick("bounce_rate")}
      value={known(engagementFeed.unsupported, rateFigure(engagement, "bounce_rate_percent"))}
      growth={growthFor({ row: engagement, key: "bounce_rate", format: spokenSignedPoints, higherIsBetter: false })}
      caption={pageCaption(PAGE_CAPTIONS.bounce)}
    />
  );
  return (
    <>
      <Status loading={false} error={figuresError} unsupported={missingFigures.length === 0 ? undefined : missingFigures.join(" ")} stale={figuresStale} empty={false} onRetry={retryFigures} />
      <div className="cards" role="group" aria-label="Key figures">
        <div className={inContext ? "cards-row" : "cards-row cards-row-6"}>
          <SelectableCard
            label="Known visitors"
            {...pick("known")}
            value={known(countsFeed.unsupported, formatNumber(field(counts, "known_visitors")))}
            growth={growthFor({ row: counts, key: "known_visitors", format: spokenSignedNumber })}
            note={`${known(countsFeed.unsupported, formatPercent(field(counts, "consented_sessions_percent")))} of sessions from people who accepted tracking`}
            caption="Unique people, counted once across the range"
            approximate
          />
          <SelectableCard
            label="Anonymous visitors"
            {...pick("anonymous")}
            value={known(countsFeed.unsupported, formatNumber(field(counts, "anonymous_visitors")))}
            growth={growthFor({ row: counts, key: "anonymous_visitors", format: spokenSignedNumber })}
            caption="Counted per visitor day, which ends at each visitor’s own midnight: a returning person counts again each day"
            approximate
          />
          <SelectableCard
            label="Sessions"
            {...pick("sessions")}
            value={known(countsFeed.unsupported, formatNumber(field(counts, "sessions")))}
            growth={growthFor({ row: counts, key: "sessions", format: spokenSignedNumber })}
            caption={pageCaption(PAGE_CAPTIONS.sessions)}
            approximate
          />
          <SelectableCard
            label="Pageviews"
            {...pick("pageviews")}
            value={known(engagementFeed.unsupported, formatNumber(field(engagement, "pageviews")))}
            growth={growthFor({ row: engagement, key: "pageviews", format: spokenSignedNumber })}
            caption={pageCaption(PAGE_CAPTIONS.pageviews)}
          />
          <SelectableCard
            label="Session duration"
            {...pick("avg_session")}
            value={known(engagementFeed.unsupported, formatSeconds(field(engagement, "avg_session_sec")))}
            growth={growthFor({ row: engagement, key: "avg_session_sec", format: spokenSignedSeconds })}
          />
          {!inContext && bounce}
        </div>
        {inContext && (
          <div className="cards-row">
            {bounce}
            <SelectableCard
              label="Landing share"
              {...pick("landing_share")}
              value={known(engagementFeed.unsupported, rateFigure(engagement, "landing_share_percent"))}
              growth={growthFor({ row: engagement, key: "landing_share", format: spokenSignedPoints })}
            />
            <SelectableCard
              label="Entry rate"
              {...pick("entry_rate")}
              value={known(engagementFeed.unsupported, rateFigure(engagement, "entry_rate_percent"))}
              growth={growthFor({ row: engagement, key: "entry_rate", format: spokenSignedPoints })}
            />
            <SelectableCard
              label="Exit rate"
              {...pick("exit_rate")}
              value={known(engagementFeed.unsupported, rateFigure(engagement, "exit_rate_percent"))}
              growth={growthFor({ row: engagement, key: "exit_rate", format: spokenSignedPoints, higherIsBetter: false })}
              caption={PAGE_CAPTIONS.exit}
            />
            {scoreCard}
          </div>
        )}
        {!inContext && <div className="cards-row">{scoreCard}</div>}
      </div>
      <Panel
        ref={chartPanel}
        focusable
        aside={
          <ul className="legend" aria-label="Chart legend">
            <li className="current">This period</li>
            {comparison === undefined ? null : <li className="previous">{comparisonTitle(comparison.compare)}</li>}
          </ul>
        }
        title={`${label} per ${hourly ? perHour : "day"}`}
      >
        <div className="chart-controls">
          <div className="chart-options">
            <SegmentedControl
              label="Chart granularity"
              value={grain}
              options={grainOptions}
              onChange={setGrain}
            />
          </div>
        </div>
        <Status loading={false} error={error} unsupported={chartUnsupported} stale={points !== undefined} empty={false} onRetry={retryChart} />
        <div className="chart-frame">
          <div className="y-axis" role="group" aria-label="Chart y axis">
            {ticks.map((tick) => (
              <span key={tick.percent} style={{ bottom: `${tick.percent}%` }}>
                {format(tick.value)}
              </span>
            ))}
          </div>
          <div className="chart-body">
            <div className="chart" role="group" aria-label={`${label} chart`}>
              <div className="chart-status">
                <Status
                  loading={loading}
                  refreshing={refreshing}
                  empty={rows.length === 0 && error === undefined && chartUnsupported === undefined}
                />
              </div>
              <LineChart
                points={rows}
                gridlines={ticks.map((tick) => tick.percent)}
                format={format}
                selected={selected}
                drillable={!hourly}
                onDrill={(day) => onChange(drillDay(state, day))}
              />
            </div>
            <div className="x-axis" role="group" aria-label="Chart x axis">
              {xLabels(
                rows.map((row) => row.label),
                unit,
              ).map((text, index) => (
                <span key={index}>{text}</span>
              ))}
            </div>
          </div>
        </div>
      </Panel>
    </>
  );
};
