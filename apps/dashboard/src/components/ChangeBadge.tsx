import { Badge } from "@/ds/Badge";
import type { CompareChoice } from "@/lib/compare-window";
import { comparisonWords } from "@/lib/comparison-words";
import { deltaOf } from "@/lib/delta";
import { type Spoken, spokenChange, spokenSignedPercent } from "@/lib/format";

export const ChangeBadge = ({
  change,
  percent,
  higherIsBetter,
  amount,
  against,
}: {
  readonly change: number;
  readonly percent?: number | null;
  readonly higherIsBetter: boolean;
  readonly amount: (value: number) => Spoken;
  readonly against: CompareChoice;
}) => {
  const delta = deltaOf({ change, higherIsBetter });
  const { text, spoken } = spokenChange({
    amount: amount(change),
    percent: typeof percent === "number" ? spokenSignedPercent(percent) : undefined,
  });
  return (
    <>
      <Badge tone={delta.tone} arrow={delta.arrow} word={delta.word}>
        <span aria-hidden="true">{text}</span>
        <span className="ds-sr">{spoken}</span>
      </Badge>
      <span className="ds-sr">vs {comparisonWords(against)}</span>
    </>
  );
};
