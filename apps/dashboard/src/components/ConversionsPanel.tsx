"use client";

import { Badge } from "@/ds/Badge";
import type { CompareChoice } from "@/lib/compare-window";
import { comparisonWords } from "@/lib/comparison-words";
import { formatPercent, spokenSignedNumber, spokenSignedPoints } from "@/lib/format";
import { type Denominator, denominatorOf, describeGoal, type Goal } from "@/lib/goals";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { ChangeBadge } from "./ChangeBadge";
import { fmt, Panel, type Row,Status } from "./ui";

type Wording = {
  readonly column: string | undefined;
  readonly note: string;
  readonly headline: (denominator: string, rate: string) => string;
};

const WORDING: Readonly<Record<Denominator, Wording>> = {
  session: { column: "Sessions", note: "Rate per session", headline: (denominator, rate) => ` of ${denominator} sessions converted (${rate})` },
  visitor: { column: "Visitors", note: "Rate per visitor", headline: (denominator, rate) => ` of ${denominator} visitors converted (${rate})` },
  page_view: {
    column: "Page views",
    note: "Rate per page view",
    headline: (denominator, rate) => ` sessions converted from ${denominator} page views (${rate})`,
  },
  none: { column: undefined, note: "Count only, no rate", headline: () => " sessions converted" },
};

const hasFigure = (value: unknown): value is number => typeof value === "number";

const rowChange = (row: Row, against: CompareChoice) => {
  if (row.status === "new") return <Badge tone="good" arrow="up" word="Up">New</Badge>;
  if (row.status === "gone") return <Badge tone="bad" arrow="down" word="Down">Gone (was {fmt(row.previous_sessions)})</Badge>;
  if (!hasFigure(row.conversions_change)) return undefined;
  return (
    <ChangeBadge
      change={row.conversions_change}
      percent={hasFigure(row.conversions_growth_percent) ? row.conversions_growth_percent : undefined}
      higherIsBetter
      amount={spokenSignedNumber}
      against={against}
    />
  );
};

const SummaryChanges = ({ summary, against }: { summary: Row; against: CompareChoice }) => (
  <>
    {hasFigure(summary.conversions_change) && (
      <>
        {" "}
        <ChangeBadge
          change={summary.conversions_change}
          percent={hasFigure(summary.conversions_growth_percent) ? summary.conversions_growth_percent : undefined}
          higherIsBetter
          amount={spokenSignedNumber}
          against={against}
        />
      </>
    )}
    {hasFigure(summary.conversion_rate_change) && (
      <>
        {" "}
        <ChangeBadge change={summary.conversion_rate_change} higherIsBetter amount={spokenSignedPoints} against={against} />
      </>
    )}
  </>
);

export const ConversionsPanel = ({
  goal,
  params,
  comparison,
}: {
  goal: Goal;
  params: QueryParams;
  comparison?: ComparisonParams;
}) => {
  const { query, label } = describeGoal(goal);
  const goalParams = {
    ...params,
    ...query,
    ...comparison,
    include_previous_period: comparison === undefined ? undefined : "true",
  };
  const feed = useEndpoint<Row>("conversions", goalParams);
  const summaryFeed = useEndpoint<Row>("conversion_summary", goalParams);
  const { data } = feed;
  const summary = summaryFeed.data?.[0];
  const denominator = denominatorOf(goal);
  const wording = WORDING[denominator];
  const note = goal.denominator === undefined ? `${wording.note} (default)` : wording.note;
  const failed = feed.error === undefined ? summaryFeed : feed;
  return (
    <Panel title={`${goal.name} · ${label}`}>
      <Status
        loading={feed.loading}
        refreshing={feed.refreshing}
        error={failed.error}
        unsupported={feed.unsupported ?? summaryFeed.unsupported}
        stale={data !== undefined}
        empty={data?.length === 0}
        onRetry={failed.retry}
      />
      {data && data.length > 0 && (
        <>
          {summaryFeed.unsupported === undefined && <p>
            <strong>{fmt(Number(summary?.conversions ?? 0))}</strong>
            {wording.headline(fmt(Number(summary?.denominator ?? 0)), formatPercent(Number(summary?.conversion_rate_percent ?? 0)))}
            {comparison !== undefined && summary !== undefined && <SummaryChanges summary={summary} against={comparison.compare} />}
          </p>}
          <p className="hint">{note}</p>
          <table>
            <thead>
              <tr>
                <th>Channel</th>
                {wording.column && <th className="num">{wording.column}</th>}
                <th className="num">Conversions</th>
                {wording.column && <th className="num">Rate</th>}
                {comparison !== undefined && <th className="num">vs {comparisonWords(comparison.compare)}</th>}
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={String(row.channel)}>
                  <td className="label"><span className="text">{row.channel}</span></td>
                  {wording.column && <td className="num">{fmt(Number(row.denominator))}</td>}
                  <td className="num">{fmt(Number(row.conversions))}</td>
                  {wording.column && <td className="num muted">{formatPercent(Number(row.conversion_rate_percent ?? 0))}</td>}
                  {comparison !== undefined && <td className="num change">{rowChange(row, comparison.compare)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Panel>
  );
};
