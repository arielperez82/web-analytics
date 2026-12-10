import { KpiCard } from "@/ds/KpiCard";
import type { CompareChoice } from "@/lib/compare-window";
import { deltaOf } from "@/lib/delta";
import { formatNumber, spokenSignedScorePoints } from "@/lib/format";
import { bandTone, bandWord, scoreNote, SPEED_SCORE_EXPLANATION, type ScoreRow } from "@/lib/speed-score";

import { deltaOfGrowth, type Growth } from "./growth";

const NO_FIGURE = "—";

const growthOf = (row: ScoreRow | undefined, against: CompareChoice): Growth => {
  if (row?.score_change == null) return "no-previous-data";
  return { ...spokenSignedScorePoints(row.score_change), delta: deltaOf({ change: row.score_change, higherIsBetter: true }), against };
};

export const ScoreCard = ({
  label,
  row,
  against,
}: {
  readonly label: string;
  readonly row: ScoreRow | undefined;
  readonly against: CompareChoice | undefined;
}) => {
  const note = row === undefined ? undefined : scoreNote(row);
  return (
    <KpiCard
      label={label}
      value={row?.score == null ? NO_FIGURE : formatNumber(row.score)}
      delta={against === undefined ? undefined : deltaOfGrowth(growthOf(row, against))}
      tips={note === undefined ? [SPEED_SCORE_EXPLANATION] : [SPEED_SCORE_EXPLANATION, note]}
      tone={bandTone(row?.band ?? null)}
      toneWord={bandWord(row?.band ?? null)}
    />
  );
};
