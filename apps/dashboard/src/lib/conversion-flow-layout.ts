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

export type FlowLabel = { readonly x: number; readonly y: number; readonly anchor: "start" | "end" };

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
  readonly label: FlowLabel;
};

export type FlowLink = {
  readonly id: string;
  readonly source: FlowNode;
  readonly target: FlowNode;
  readonly sessions: number;
  readonly sharePercent: number;
  readonly width: number;
  readonly path: string;
};

export type FlowLayout = { readonly nodes: readonly FlowNode[]; readonly links: readonly FlowLink[] };

export type FlowSize = {
  readonly width: number;
  readonly height: number;
  readonly nodeWidth?: number;
  readonly nodePadding?: number;
};

type StepFigures = { id: string; step: string; column: number; sessions: number; sharePercent: number };
type FlowFigures = { id: string; sessions: number; sharePercent: number };
type LaidNode = SankeyNode<StepFigures, FlowFigures>;
type LaidLink = SankeyLink<StepFigures, FlowFigures>;

const LABEL_GAP = 6;
const DEFAULT_NODE_WIDTH = 12;
const DEFAULT_NODE_PADDING = 14;

const STACKING: Readonly<Record<string, number>> = { "(other)": 1, "(earlier)": 2, "(entry)": 3 };

const stepId = (step: string, column: number): string => `${step}@${String(column)}`;

const stepsOf = (row: ConversionFlowRow): readonly StepFigures[] => [
  { id: stepId(row.from_step, row.from_column), step: row.from_step, column: row.from_column, sessions: row.from_sessions, sharePercent: row.from_share_percent },
  { id: stepId(row.to_step, row.to_column), step: row.to_step, column: row.to_column, sessions: row.to_sessions, sharePercent: row.to_share_percent },
];

const stackOrder = (a: LaidNode, b: LaidNode): number =>
  (STACKING[a.step] ?? 0) - (STACKING[b.step] ?? 0) || b.sessions - a.sessions || a.step.localeCompare(b.step);

const coordinates = (node: LaidNode) => ({ x0: node.x0 ?? 0, x1: node.x1 ?? 0, y0: node.y0 ?? 0, y1: node.y1 ?? 0 });

const laidOut = (node: LaidNode): FlowNode => {
  const { x0, x1, y0, y1 } = coordinates(node);
  const middle = (y0 + y1) / 2;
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
    label: node.column === 0 ? { x: x0 - LABEL_GAP, y: middle, anchor: "end" } : { x: x1 + LABEL_GAP, y: middle, anchor: "start" },
  };
};

const linkPath = sankeyLinkHorizontal<StepFigures, FlowFigures>();

/**
 * Places the API's flows as a Sankey diagram: each step in its column counted back from the goal, the goal at the
 * right, heights and widths scaled from the API's sessions. Geometry only; every figure is the API's, carried over.
 */
export const layoutConversionFlow = (rows: readonly ConversionFlowRow[], size: FlowSize): FlowLayout => {
  if (rows.length === 0) return { nodes: [], links: [] };
  const steps = [...new Map(rows.flatMap(stepsOf).map((step) => [step.id, step])).values()];
  const deepest = Math.max(...steps.map((step) => step.column));
  const graph = sankey<StepFigures, FlowFigures>()
    .nodeId((node) => node.id)
    .nodeAlign((node) => deepest - node.column)
    .nodeSort(stackOrder)
    .nodeWidth(size.nodeWidth ?? DEFAULT_NODE_WIDTH)
    .nodePadding(size.nodePadding ?? DEFAULT_NODE_PADDING)
    .extent([
      [0, 0],
      [size.width, size.height],
    ])({
    nodes: steps.map((step) => ({ ...step })),
    links: rows.map((row) => ({
      id: `${stepId(row.from_step, row.from_column)}>${stepId(row.to_step, row.to_column)}`,
      source: stepId(row.from_step, row.from_column),
      target: stepId(row.to_step, row.to_column),
      value: row.sessions,
      sessions: row.sessions,
      sharePercent: row.share_percent,
    })),
  });
  const nodes = graph.nodes.map(laidOut);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const endOf = (end: LaidLink["source"]): FlowNode => {
    const id = typeof end === "object" ? end.id : String(end);
    const node = byId.get(id);
    if (node === undefined) throw new Error(`Flow ends at an unknown step: ${id}`);
    return node;
  };
  const links = graph.links.map((link) => ({
    id: link.id,
    source: endOf(link.source),
    target: endOf(link.target),
    sessions: link.sessions,
    sharePercent: link.sharePercent,
    width: link.width ?? 0,
    path: linkPath(link) ?? "",
  }));
  return { nodes, links };
};
