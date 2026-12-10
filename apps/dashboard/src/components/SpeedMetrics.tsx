import { Badge } from "@/ds/Badge";
import type { CompareChoice } from "@/lib/compare-window";
import { formatNumber, formatPercent, spokenSignedScorePoints } from "@/lib/format";
import { bandTone, bandWord, type MetricRow } from "@/lib/real-experience-score";
import { orderVitals } from "@/lib/vitals-order";

import { ChangeBadge } from "./ChangeBadge";
import { fmt, Panel, Status } from "./ui";
import { VitalChange } from "./vitals";

const SPLIT = [
  { key: "good_percent", word: "Good", tone: "good" },
  { key: "needs_improvement_percent", word: "needs improvement", tone: "warn" },
  { key: "poor_percent", word: "poor", tone: "bad" },
] as const;

const Split = ({ row }: { row: MetricRow }) => (
  <div className="split" role="img" aria-label={SPLIT.map(({ key, word }) => `${word} ${formatPercent(row[key])}`).join(", ")}>
    {SPLIT.map(({ key, tone }) => (
      <span key={key} data-tone={tone} style={{ width: `${String(row[key])}%` }} />
    ))}
  </div>
);

const MetricCard = ({ row, against }: { row: MetricRow; against: CompareChoice | undefined }) => (
  <div className="card">
    <span>{row.metric_name} p75</span>
    <strong>
      {fmt(row.p75)} <small>{row.units}</small>
    </strong>
    {against !== undefined && <VitalChange row={row} against={against} />}
    <Badge tone={bandTone(row.band) ?? "neutral"}>
      Score {formatNumber(row.score)}
      <span className="ds-sr"> {bandWord(row.band)}</span>
    </Badge>
    {against !== undefined && row.score_change !== null && (
      <div className="delta">
        <ChangeBadge change={row.score_change} higherIsBetter amount={spokenSignedScorePoints} against={against} />
      </div>
    )}
    <Split row={row} />
    <small className="muted">Weight {formatNumber(row.weight)}%</small>
  </div>
);

export const VitalsPanel = ({
  rows,
  against,
  status,
}: {
  rows: readonly MetricRow[];
  against: CompareChoice | undefined;
  status: Parameters<typeof Status>[0];
}) => (
  <Panel title="Core Web Vitals">
    <Status {...status} />
    <div className="cards">
      <div className="cards-row">
        {orderVitals(rows.filter((row) => row.form_factor === "all")).map((row) => (
          <MetricCard key={row.metric_name} row={row} against={against} />
        ))}
      </div>
    </div>
  </Panel>
);

const FACTORS = ["mobile", "desktop"] as const;

const cellOf = (rows: readonly MetricRow[], factor: string, metric: string): readonly string[] => {
  const row = rows.find((candidate) => candidate.form_factor === factor && candidate.metric_name === metric);
  return row === undefined ? ["—", "—"] : [`${fmt(row.p75)} ${row.units}`, formatNumber(row.score)];
};

export const DevicePanel = ({ rows, status }: { rows: readonly MetricRow[]; status: Parameters<typeof Status>[0] }) => (
  <Panel title="Mobile and desktop">
    <Status {...status} />
    <table>
      <thead>
        <tr>
          <th>Metric</th>
          <th className="num">Mobile p75</th>
          <th className="num">Mobile score</th>
          <th className="num">Desktop p75</th>
          <th className="num">Desktop score</th>
        </tr>
      </thead>
      <tbody>
        {orderVitals(rows.filter((row) => row.form_factor === "all")).map(({ metric_name }) => (
          <tr key={metric_name}>
            <td>{metric_name}</td>
            {FACTORS.flatMap((factor) => cellOf(rows, factor, metric_name)).map((text, index) => (
              <td key={index} className="num">
                {text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </Panel>
);
