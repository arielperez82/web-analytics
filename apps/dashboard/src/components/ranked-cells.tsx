import { Badge } from "@/ds/Badge";
import type { CompareChoice } from "@/lib/compare-window";
import { spokenSignedNumber } from "@/lib/format";
import { splitForMiddleTruncation } from "@/lib/middle-truncate";

import { ChangeBadge } from "./ChangeBadge";
import { fmt, type Row } from "./ui";

export const changeOf = (row: Row, against: CompareChoice) => {
  if (row.status === "new") return <Badge tone="good" arrow="up" word="Up">New</Badge>;
  if (row.status === "gone") return <Badge tone="bad" arrow="down" word="Down">Gone (was {fmt(row.previous_sessions)})</Badge>;
  return (
    <ChangeBadge
      change={Number(row.sessions_change ?? 0)}
      percent={Number(row.sessions_growth_percentage ?? 0)}
      higherIsBetter
      amount={spokenSignedNumber}
      against={against}
    />
  );
};

export const RowLabel = ({ value }: { value: string }) => {
  const { head, tail } = splitForMiddleTruncation(value);
  if (tail === "") return <span className="text">{value}</span>;
  return (
    <span className="text" title={value}>
      <span className="ds-sr">{value}</span>
      <span className="text-head" aria-hidden="true">{head}</span>
      <span className="text-tail" aria-hidden="true">{tail}</span>
    </span>
  );
};
