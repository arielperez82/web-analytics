import { Badge } from "@/ds/Badge";
import type { CompareChoice } from "@/lib/compare-window";
import { comparisonWords } from "@/lib/comparison-words";
import type { Delta } from "@/lib/delta";
import type { Spoken } from "@/lib/format";

export type Growth = (Spoken & { readonly delta: Delta; readonly against: CompareChoice }) | "no-previous-data";

const NO_PREVIOUS_DATA = "No previous data";

export const deltaOfGrowth = (growth: Growth | undefined) => {
  if (growth === undefined) return undefined;
  if (growth === "no-previous-data") return <Badge tone="neutral">{NO_PREVIOUS_DATA}</Badge>;
  return (
    <>
      <Badge tone={growth.delta.tone} arrow={growth.delta.arrow} word={growth.delta.word}>
        <span aria-hidden="true">{growth.text}</span>
        <span className="ds-sr">{growth.spoken}</span>
      </Badge>
      <span className="ds-sr">vs {comparisonWords(growth.against)}</span>
    </>
  );
};
