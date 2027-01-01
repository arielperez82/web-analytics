"use client";

import { type KeyboardEvent, useEffect, useMemo, useState } from "react";

import {
  type ConversionFlowRow,
  conversionFlowSize,
  type FlowItem,
  type FlowTip,
  flowReadingOrder,
  layoutConversionFlow,
} from "@/lib/conversion-flow-layout";
import { abbreviateStep, flowStepKind, flowStepName } from "@/lib/conversion-flow-steps";
import { formatPercent } from "@/lib/format";
import { describeGoal, type Goal } from "@/lib/goals";
import type { QueryParams } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";

import { fmt, Status } from "./ui";

const LABEL_LENGTH = 24;
const ITEM_SELECTOR = "[data-flow-item]";

const NUMBER_FIELDS = ["from_column", "to_column", "sessions", "share_percent", "from_sessions", "from_share_percent", "to_sessions", "to_share_percent", "conversions"] as const;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFlowRow = (value: unknown): value is ConversionFlowRow =>
  isRecord(value) &&
  typeof value.from_step === "string" &&
  typeof value.to_step === "string" &&
  NUMBER_FIELDS.every((field) => typeof value[field] === "number");

const sessionsText = (sessions: number): string => `${fmt(sessions)} ${sessions === 1 ? "session" : "sessions"}`;

const shareText = (share: number): string => `${formatPercent(share)} of converting sessions`;

const placeText = (column: number, goalName: string): string =>
  `${fmt(column)} ${column === 1 ? "step" : "steps"} before ${goalName}`;

type Reading = { readonly title: string; readonly sessions: number; readonly share: number; readonly place?: string };

const readingOf = (item: FlowItem, goalName: string): Reading => {
  if (item.kind === "flow") {
    const { source, target, sessions, sharePercent } = item.link;
    return { title: `${flowStepName(source.step, goalName)} → ${flowStepName(target.step, goalName)}`, sessions, share: sharePercent };
  }
  const { step, column, sessions, sharePercent } = item.node;
  return { title: flowStepName(step, goalName), sessions, share: sharePercent, ...(column === 0 ? {} : { place: placeText(column, goalName) }) };
};

const spoken = (item: FlowItem, goalName: string): string => {
  const { title, sessions, share, place } = readingOf(item, goalName);
  const figures = `${sessionsText(sessions)}, ${shareText(share)}`;
  if (item.kind === "flow")
    return `From ${flowStepName(item.link.source.step, goalName)} to ${flowStepName(item.link.target.step, goalName)}: ${figures}`;
  return place === undefined ? `${title}: ${figures}` : `${title}, ${place}: ${figures}`;
};

const tipOf = (item: FlowItem): FlowTip => (item.kind === "flow" ? item.link.tip : item.node.tip);

const moveFocus = (event: KeyboardEvent<SVGElement>): boolean => {
  const items = Array.from(event.currentTarget.ownerSVGElement?.querySelectorAll<SVGElement>(ITEM_SELECTOR) ?? []);
  const at = items.indexOf(event.currentTarget);
  const targets: Readonly<Record<string, SVGElement | undefined>> = {
    ArrowRight: items[at + 1],
    ArrowDown: items[at + 1],
    ArrowLeft: items[at - 1],
    ArrowUp: items[at - 1],
    Home: items[0],
    End: items.at(-1),
  };
  const target = targets[event.key];
  if (target === undefined) return false;
  event.preventDefault();
  target.focus();
  return true;
};

const FlowTipBox = ({ item, goalName }: { item: FlowItem; goalName: string }) => {
  const { title, sessions, share, place } = readingOf(item, goalName);
  const { x, y, placement, align } = tipOf(item);
  return (
    <div role="tooltip" className="tip flow-tip" data-placement={placement} data-align={align} style={{ left: x, top: y }}>
      <small>{title}</small>
      <strong>{sessionsText(sessions)}</strong>
      <small>{shareText(share)}</small>
      {place === undefined ? null : <small>{place}</small>}
    </div>
  );
};

const FlowDiagram = ({ rows, goalName }: { rows: readonly ConversionFlowRow[]; goalName: string }) => {
  const size = useMemo(() => conversionFlowSize(rows), [rows]);
  const layout = useMemo(() => layoutConversionFlow(rows, size), [rows, size]);
  const order = useMemo(() => flowReadingOrder(layout), [layout]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [lastFocused, setLastFocused] = useState<string | null>(null);
  const tabStop = order.some((item) => item.id === lastFocused) ? lastFocused : order[0]?.id;
  const active = dismissed ? undefined : order.find((item) => item.id === (hovered ?? focused));
  const showing = active !== undefined;
  useEffect(() => {
    if (!showing) return undefined;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setDismissed(true);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [showing]);
  const show = (id: string, set: (id: string) => void) => {
    setDismissed(false);
    set(id);
  };
  const itemProps = (item: FlowItem) => ({
    "data-flow-item": "",
    "data-active": active?.id === item.id ? "" : undefined,
    role: "img",
    "aria-label": spoken(item, goalName),
    tabIndex: item.id === tabStop ? 0 : -1,
    onMouseEnter: () => show(item.id, setHovered),
    onMouseLeave: () => setHovered(null),
    onFocus: () => {
      setLastFocused(item.id);
      show(item.id, setFocused);
    },
    onBlur: () => setFocused(null),
    onKeyDown: (event: KeyboardEvent<SVGElement>) => {
      if (!moveFocus(event) && event.key === "Escape") setDismissed(true);
    },
  });
  return (
    <div className="flow-box">
      <svg
        role="group"
        aria-label={`Flow of converting sessions to ${goalName}, left to right, each column a step nearer the goal`}
        width={size.width}
        height={size.height}
        viewBox={`0 0 ${String(size.width)} ${String(size.height)}`}
      >
        {order.map((item) =>
          item.kind === "flow" ? (
            <path key={item.id} className="flow-link" d={item.link.path} strokeWidth={item.link.width} {...itemProps(item)} />
          ) : (
            <g key={item.id} className="flow-step" data-kind={flowStepKind(item.node.step)} {...itemProps(item)}>
              <rect x={item.node.x0} y={item.node.y0} width={item.node.width} height={item.node.height} />
            </g>
          ),
        )}
        <g className="flow-labels" aria-hidden="true">
          {layout.nodes.map((node) => (
            <text key={node.id} x={node.label.x} y={node.label.y} data-kind={flowStepKind(node.step)}>
              {abbreviateStep(flowStepName(node.step, goalName), LABEL_LENGTH)}
            </text>
          ))}
        </g>
      </svg>
      {active === undefined ? null : <FlowTipBox item={active} goalName={goalName} />}
    </div>
  );
};

export const ConversionFlow = ({ goal, depth, params }: { goal: Goal; depth: number; params: QueryParams }) => {
  const { data, loading, error, unsupported, refreshing, retry } = useEndpoint<unknown>("conversion_flows", {
    ...params,
    ...describeGoal(goal).query,
    goal_denominator: undefined,
    depth: String(depth),
  });
  const rows = useMemo(() => (data ?? []).filter(isFlowRow), [data]);
  return (
    <>
      <Status loading={loading} refreshing={refreshing} error={error} unsupported={unsupported} stale={data !== undefined} empty={false} onRetry={retry} />
      {rows.length > 0 && <FlowDiagram rows={rows} goalName={goal.name} />}
    </>
  );
};
