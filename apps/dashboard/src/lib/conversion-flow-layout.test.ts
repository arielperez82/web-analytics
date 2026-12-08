import { describe, expect, it } from "vitest";

import { type ConversionFlowRow, conversionFlowSize, flowReadingOrder, layoutConversionFlow } from "./conversion-flow-layout";

type Flow = readonly [from: string, to: string, sessions: number];

const STEP_SESSIONS: Readonly<Record<string, number>> = {
  "(entry)@3": 3,
  "/home@2": 2,
  "(other)@2": 1,
  "/pricing@1": 2,
  "/blog@1": 1,
  "(goal)@0": 3,
};

const flowRow = ([from, to, sessions]: Flow): ConversionFlowRow => {
  const [fromStep = "", fromColumn = ""] = from.split("@");
  const [toStep = "", toColumn = ""] = to.split("@");
  return {
    from_column: Number(fromColumn),
    from_step: fromStep,
    to_column: Number(toColumn),
    to_step: toStep,
    sessions,
    share_percent: sessions * 11,
    from_sessions: STEP_SESSIONS[from] ?? 0,
    from_share_percent: (STEP_SESSIONS[from] ?? 0) * 11,
    to_sessions: STEP_SESSIONS[to] ?? 0,
    to_share_percent: (STEP_SESSIONS[to] ?? 0) * 11,
    conversions: 3,
  };
};

const ROWS: readonly ConversionFlowRow[] = (
  [
    ["(entry)@3", "/home@2", 2],
    ["(entry)@3", "(other)@2", 1],
    ["/home@2", "/pricing@1", 2],
    ["(other)@2", "/blog@1", 1],
    ["/pricing@1", "(goal)@0", 2],
    ["/blog@1", "(goal)@0", 1],
  ] satisfies readonly Flow[]
).map(flowRow);

const SIZE = { width: 800, height: 400, labelRoom: 120 };

const nodeOf = (layout: ReturnType<typeof layoutConversionFlow>, id: string) => {
  const node = layout.nodes.find((candidate) => candidate.id === id);
  if (node === undefined) throw new Error(`no node ${id}`);
  return node;
};

const heightOf = (node: { readonly height: number }) => node.height;

describe("layoutConversionFlow", () => {
  it("draws each step once, in its column counted back from the goal, the goal at the right leaving room for its label", () => {
    const layout = layoutConversionFlow(ROWS, SIZE);

    expect(layout.nodes.map((node) => node.id).toSorted()).toEqual(Object.keys(STEP_SESSIONS).toSorted());
    const xOf = (id: string) => nodeOf(layout, id).x0;
    expect(xOf("(entry)@3")).toBe(0);
    expect(xOf("/home@2")).toBe(xOf("(other)@2"));
    expect(xOf("/pricing@1")).toBe(xOf("/blog@1"));
    expect([xOf("(entry)@3"), xOf("/home@2"), xOf("/pricing@1"), xOf("(goal)@0")]).toEqual(
      [xOf("(entry)@3"), xOf("/home@2"), xOf("/pricing@1"), xOf("(goal)@0")].toSorted((a, b) => a - b),
    );
    expect(nodeOf(layout, "(goal)@0").x1).toBe(SIZE.width - SIZE.labelRoom);
  });

  it("puts the first column at the left edge even when the deepest step is not entry", () => {
    const layout = layoutConversionFlow([flowRow(["(earlier)@2", "/a@1", 1]), flowRow(["/a@1", "(goal)@0", 1])], SIZE);

    expect(nodeOf(layout, "(earlier)@2").x0).toBe(0);
    expect(nodeOf(layout, "(goal)@0").x1).toBe(SIZE.width - SIZE.labelRoom);
  });

  it("carries the API's sessions and shares onto every step and flow, unchanged", () => {
    const layout = layoutConversionFlow(ROWS, SIZE);

    expect(nodeOf(layout, "/home@2")).toMatchObject({ step: "/home", column: 2, sessions: 2, sharePercent: 22 });
    expect(nodeOf(layout, "(goal)@0")).toMatchObject({ step: "(goal)", column: 0, sessions: 3, sharePercent: 33 });
    expect(layout.links.map((link) => [link.source.id, link.target.id, link.sessions, link.sharePercent])).toEqual([
      ["(entry)@3", "/home@2", 2, 22],
      ["(entry)@3", "(other)@2", 1, 11],
      ["/home@2", "/pricing@1", 2, 22],
      ["(other)@2", "/blog@1", 1, 11],
      ["/pricing@1", "(goal)@0", 2, 22],
      ["/blog@1", "(goal)@0", 1, 11],
    ]);
  });

  it("sizes steps and flows in proportion to their sessions", () => {
    const layout = layoutConversionFlow(ROWS, SIZE);

    expect(heightOf(nodeOf(layout, "/home@2"))).toBeCloseTo(2 * heightOf(nodeOf(layout, "(other)@2")));
    expect(nodeOf(layout, "/home@2")).toMatchObject({ width: 12, height: nodeOf(layout, "/home@2").y1 - nodeOf(layout, "/home@2").y0 });
    expect(heightOf(nodeOf(layout, "(goal)@0"))).toBeCloseTo(3 * heightOf(nodeOf(layout, "/blog@1")));
    const [wide, narrow] = layout.links;
    expect(wide?.width).toBeCloseTo(2 * (narrow?.width ?? 0));
    expect(wide?.path).toMatch(/^M[\d.]+,[\d.]+C/);
  });

  it("orders each column so flows from the steps before do not cross where they need not", () => {
    const layout = layoutConversionFlow(
      [
        { ...flowRow(["(entry)@2", "/home@1", 4]), from_sessions: 4, to_sessions: 4 },
        { ...flowRow(["(earlier)@2", "/blog@1", 1]), from_sessions: 1, to_sessions: 1 },
        { ...flowRow(["/home@1", "(goal)@0", 4]), from_sessions: 4, to_sessions: 5 },
        { ...flowRow(["/blog@1", "(goal)@0", 1]), from_sessions: 1, to_sessions: 5 },
      ],
      SIZE,
    );
    const above = (upper: string, lower: string) => nodeOf(layout, upper).y0 < nodeOf(layout, lower).y0;

    expect(above("(entry)@2", "(earlier)@2")).toBe(above("/home@1", "/blog@1"));
  });

  it("places each label just right of its step, level with its middle", () => {
    const layout = layoutConversionFlow(ROWS, SIZE);
    const goal = nodeOf(layout, "(goal)@0");
    const home = nodeOf(layout, "/home@2");

    expect(goal.label).toEqual({ x: goal.x1 + 6, y: (goal.y0 + goal.y1) / 2 });
    expect(home.label).toEqual({ x: home.x1 + 6, y: (home.y0 + home.y1) / 2 });
  });

  it("anchors a step's tip at its top right and a flow's at its middle", () => {
    const layout = layoutConversionFlow(ROWS, SIZE);
    const home = nodeOf(layout, "/home@2");
    const pricing = nodeOf(layout, "/pricing@1");
    const flow = layout.links.find((link) => link.id === "/home@2>/pricing@1");

    expect(home.tip).toMatchObject({ x: home.x1, y: home.y0 });
    expect(flow?.tip.x).toBeCloseTo((home.x1 + pricing.x0) / 2);
    expect(flow?.tip.y).toBeGreaterThanOrEqual(Math.min(home.y0, pricing.y0));
    expect(flow?.tip.y).toBeLessThanOrEqual(Math.max(home.y1, pricing.y1));
  });

  it("leaves the API's rows as they were", () => {
    const rows = ROWS.map((row) => ({ ...row }));

    layoutConversionFlow(rows, SIZE);

    expect(rows).toEqual(ROWS);
  });

  it("opens a tip below a point near the top and inward from a point near either side, so it stays in the box", () => {
    const layout = layoutConversionFlow(ROWS, SIZE);
    const entry = nodeOf(layout, "(entry)@3");
    const goal = nodeOf(layout, "(goal)@0");
    const lowest = layout.nodes.toSorted((a, b) => b.y0 - a.y0)[0];

    expect(entry.tip).toMatchObject({ placement: "below", align: "start" });
    expect(goal.tip.align).toBe("end");
    expect(lowest?.tip.placement).toBe("above");
    expect(layout.links.find((link) => link.id === "/home@2>/pricing@1")?.tip.align).toBe("middle");
  });

  it("opens a tip below any step nearer the top than a tip is tall, so the box never cuts it off", () => {
    const layout = layoutConversionFlow(
      ["/a", "/b", "/c"].map((page) => ({ ...flowRow([`${page}@1`, "(goal)@0", 1]), from_sessions: 1 })),
      { width: 800, height: 200, labelRoom: 120 },
    );
    const nearTop = layout.nodes.filter((node) => node.y0 > 0 && node.y0 < 96);

    expect(nearTop.length).toBeGreaterThan(0);
    expect(nearTop.map((node) => node.tip.placement)).toEqual(nearTop.map(() => "below"));
  });

  it("reads column by column from the left, each column's steps top to bottom and then the flows leaving it", () => {
    const layout = layoutConversionFlow(ROWS, SIZE);

    expect(flowReadingOrder(layout).map((item) => item.id)).toEqual([
      "(entry)@3",
      "(entry)@3>/home@2",
      "(entry)@3>(other)@2",
      "/home@2",
      "(other)@2",
      "/home@2>/pricing@1",
      "(other)@2>/blog@1",
      "/pricing@1",
      "/blog@1",
      "/pricing@1>(goal)@0",
      "/blog@1>(goal)@0",
      "(goal)@0",
    ]);
  });

  it("makes room for every column and for the busiest column's steps", () => {
    const shallow = conversionFlowSize([flowRow(["(entry)@1", "(goal)@0", 1])]);
    const deep = conversionFlowSize(ROWS);
    const crowded = conversionFlowSize(
      Array.from({ length: 12 }, (_, index) => flowRow([`/p${String(index)}@1`, "(goal)@0", 1])),
    );

    expect(deep.width).toBeGreaterThan(shallow.width);
    expect(crowded.height).toBeGreaterThan(deep.height);
    expect(deep.height).toBe(shallow.height);
  });

  it("has nothing to draw without flows", () => {
    expect(layoutConversionFlow([], SIZE)).toEqual({ nodes: [], links: [] });
  });
});
