import { Badge } from "@/ds/Badge";
import type { CompareChoice } from "@/lib/compare-window";
import { spokenSignedNumber, spokenSignedPoints } from "@/lib/format";
import { splitForMiddleTruncation } from "@/lib/middle-truncate";

import { ChangeBadge } from "./ChangeBadge";
import { fmt, type Row } from "./ui";

export const presenceBadge = (status: unknown, previousSessions: number | string | null | undefined) => {
  if (status === "new") return <Badge tone="good" arrow="up" word="Up">New</Badge>;
  if (status === "gone") return <Badge tone="bad" arrow="down" word="Down">Gone (was {fmt(previousSessions)})</Badge>;
  return undefined;
};

const directionOf = (change: number): "up" | "down" | "flat" => {
  if (change > 0) return "up";
  return change < 0 ? "down" : "flat";
};

export const PointsChangeBadge = ({ change }: { change: number }) => {
  const { text, spoken } = spokenSignedPoints(change);
  return (
    <Badge tone="neutral" arrow={directionOf(change)}>
      <span aria-hidden="true">{text}</span>
      <span className="ds-sr">{spoken}</span>
    </Badge>
  );
};

export const changeOf = (row: Row, against: CompareChoice) => {
  const presence = presenceBadge(row.status, row.previous_sessions);
  if (presence !== undefined) return presence;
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
