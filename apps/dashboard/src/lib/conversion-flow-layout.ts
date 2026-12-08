import { sankey, sankeyLinkHorizontal, type SankeyLink, type SankeyNode } from "d3-sankey";

export type ConversionFlowRow = {
  readonly from_column: number;
  readonly from_step: string;
  readonly to_column: number;
  readonly to_step: string;
  readonly sessions: number;
  readonly share_percent: number;
  readonly from_sessions: number;
  readonly from_share_percent: number;
  readonly to_sessions: number;
  readonly to_share_percent: number;
  readonly conversions: number;
};

export type FlowPoint = { readonly x: number; readonly y: number };

/** Where a tip opens from its point: above unless too near the top, and inward when near either side. */
export type FlowTip = FlowPoint & { readonly placement: "above" | "below"; readonly align: "start" | "middle" | "end" };

export type FlowNode = {
  readonly id: string;
  readonly step: string;
  readonly column: number;
  readonly sessions: number;
  readonly sharePercent: number;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly width: number;
  readonly height: number;
  readonly label: FlowPoint;
  readonly tip: FlowTip;
};

export type FlowLink = {
  readonly id: string;
  readonly source: FlowNode;
  readonly target: FlowNode;
  readonly sessions: number;
  readonly sharePercent: number;
  readonly width: number;
  readonly path: string;
  readonly tip: FlowTip;
};

export type FlowLayout = { readonly nodes: readonly FlowNode[]; readonly links: readonly FlowLink[] };

export type FlowSize = {
  readonly width: number;
  readonly height: number;
  readonly labelRoom?: number;
  readonly nodeWidth?: number;
  readonly nodePadding?: number;
};

type StepFigures = { id: string; step: string; column: number; sessions: number; sharePercent: number };
type FlowFigures = { id: string; sessions: number; sharePercent: number };
type LaidNode = SankeyNode<StepFigures, FlowFigures>;
type LaidLink = SankeyLink<StepFigures, FlowFigures>;

const LABEL_GAP = 6;
const DEFAULT_LABEL_ROOM = 160;
const DEFAULT_NODE_WIDTH = 12;
const DEFAULT_NODE_PADDING = 14;
const COLUMN_SPACING = 190;
const STEP_HEIGHT = 44;
const MIN_HEIGHT = 240;
const TIP_HEIGHT = 64;
const TIP_HALF_WIDTH = 140;

const STACKING: Readonly<Record<string, number>> = { "(other)": 1, "(earlier)": 2, "(entry)": 3 };

const stepId = (step: string, column: number): string => `${step}@${String(column)}`;

const stepsOf = (row: ConversionFlowRow): readonly StepFigures[] => [
  { id: stepId(row.from_step, row.from_column), step: row.from_step, column: row.from_column, sessions: row.from_sessions, sharePercent: row.from_share_percent },
  { id: stepId(row.to_step, row.to_column), step: row.to_step, column: row.to_column, sessions: row.to_sessions, sharePercent: row.to_share_percent },
];

const stackOrder = (a: StepFigures, b: StepFigures): number =>
  (STACKING[a.step] ?? 0) - (STACKING[b.step] ?? 0) || b.sessions - a.sessions || a.step.localeCompare(b.step);

const coordinates = (node: LaidNode) => ({ x0: node.x0 ?? 0, x1: node.x1 ?? 0, y0: node.y0 ?? 0, y1: node.y1 ?? 0 });

const tipAlign = (x: number, width: number): FlowTip["align"] => {
  if (x < TIP_HALF_WIDTH) return "start";
  return x > width - TIP_HALF_WIDTH ? "end" : "middle";
};

const tipAt = (point: FlowPoint, width: number): FlowTip => ({
  ...point,
  placement: point.y < TIP_HEIGHT ? "below" : "above",
  align: tipAlign(point.x, width),
});

const laidOut = (width: number) => (node: LaidNode): FlowNode => {
  const { x0, x1, y0, y1 } = coordinates(node);
  return {
    id: node.id,
    step: node.step,
    column: node.column,
    sessions: node.sessions,
    sharePercent: node.sharePercent,
    x0,
    x1,
    y0,
    y1,
    width: x1 - x0,
    height: y1 - y0,
    label: { x: x1 + LABEL_GAP, y: (y0 + y1) / 2 },
    tip: tipAt({ x: x1, y: y0 }, width),
  };
};

const linkPath = sankeyLinkHorizontal<StepFigures, FlowFigures>();

const flowPoint = (link: LaidLink, source: FlowNode, target: FlowNode): FlowPoint => ({
  x: (source.x1 + target.x0) / 2,
  y: ((link.y0 ?? source.y0) + (link.y1 ?? target.y0)) / 2,
});

const deepestColumn = (rows: readonly ConversionFlowRow[]): number => Math.max(0, ...rows.map((row) => row.from_column));

/** Room for every column of steps with their labels, and for the busiest column's steps stacked. */
export const conversionFlowSize = (rows: readonly ConversionFlowRow[]): { readonly width: number; readonly height: number } => {
  const steps = rows.flatMap(stepsOf);
  const stepsIn = (column: number): number => new Set(steps.filter((step) => step.column === column).map((step) => step.step)).size;
  const busiest = Math.max(0, ...[...new Set(steps.map((step) => step.column))].map(stepsIn));
  return {
    width: deepestColumn(rows) * COLUMN_SPACING + DEFAULT_NODE_WIDTH + DEFAULT_LABEL_ROOM,
    height: Math.max(MIN_HEIGHT, busiest * STEP_HEIGHT),
  };
};

/**
 * Places the API's flows as a Sankey diagram: each step in its column counted back from the goal, the goal at the
 * right, heights and widths scaled from the API's sessions. Each column starts busiest page first, then (other),
 * (earlier) and (entry), and d3-sankey may reorder it to keep flows from crossing. Geometry only; every figure is the
 * API's, carried over.
 */
export const layoutConversionFlow = (rows: readonly ConversionFlowRow[], size: FlowSize): FlowLayout => {
  if (rows.length === 0) return { nodes: [], links: [] };
  const steps = [...new Map(rows.flatMap(stepsOf).map((step) => [step.id, step])).values()];
  const deepest = deepestColumn(rows);
  const graph = sankey<StepFigures, FlowFigures>()
    .nodeId((node) => node.id)
    .nodeAlign((node) => deepest - node.column)
    .nodeWidth(size.nodeWidth ?? DEFAULT_NODE_WIDTH)
    .nodePadding(size.nodePadding ?? DEFAULT_NODE_PADDING)
    .extent([
      [0, 0],
      [size.width - (size.labelRoom ?? DEFAULT_LABEL_ROOM), size.height],
    ])({
    nodes: steps.toSorted(stackOrder).map((step) => ({ ...step })),
    links: rows.map((row) => ({
      id: `${stepId(row.from_step, row.from_column)}>${stepId(row.to_step, row.to_column)}`,
      source: stepId(row.from_step, row.from_column),
      target: stepId(row.to_step, row.to_column),
      value: row.sessions,
      sessions: row.sessions,
      sharePercent: row.share_percent,
    })),
  });
  const nodes = graph.nodes.map(laidOut(size.width));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const endOf = (end: LaidLink["source"]): FlowNode => {
    const id = typeof end === "object" ? end.id : String(end);
    const node = byId.get(id);
    if (node === undefined) throw new Error(`Flow ends at an unknown step: ${id}`);
    return node;
  };
  const links = graph.links.map((link) => {
    const source = endOf(link.source);
    const target = endOf(link.target);
    return {
      id: link.id,
      source,
      target,
      sessions: link.sessions,
      sharePercent: link.sharePercent,
      width: link.width ?? 0,
      path: linkPath(link) ?? "",
      tip: tipAt(flowPoint(link, source, target), size.width),
    };
  });
  return { nodes, links };
};

export type FlowItem =
  | { readonly kind: "step"; readonly id: string; readonly node: FlowNode }
  | { readonly kind: "flow"; readonly id: string; readonly link: FlowLink };

/** The order a reader meets steps and flows in: column by column from the left, steps top to bottom, then the flows leaving them. */
export const flowReadingOrder = ({ nodes, links }: FlowLayout): readonly FlowItem[] =>
  [...new Set(nodes.map((node) => node.column))]
    .toSorted((a, b) => b - a)
    .flatMap((column) => [
      ...nodes
        .filter((node) => node.column === column)
        .toSorted((a, b) => a.y0 - b.y0)
        .map((node): FlowItem => ({ kind: "step", id: node.id, node })),
      ...links.filter((link) => link.source.column === column).map((link): FlowItem => ({ kind: "flow", id: link.id, link })),
    ]);
