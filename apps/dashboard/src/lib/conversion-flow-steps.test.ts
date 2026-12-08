import { describe, expect, it } from "vitest";

import { abbreviateStep, flowStepKind, flowStepName } from "./conversion-flow-steps";

describe("flowStepName", () => {
  it.each([
    ["(entry)", "Entry"],
    ["(earlier)", "Earlier pages"],
    ["(other)", "Other pages"],
    ["(goal)", "Signed up"],
    ["/pricing", "/pricing"],
  ])("names %s as %s", (step, name) => {
    expect(flowStepName(step, "Signed up")).toBe(name);
  });
});

describe("flowStepKind", () => {
  it.each([
    ["(goal)", "goal"],
    ["(entry)", "marker"],
    ["(earlier)", "marker"],
    ["(other)", "marker"],
    ["/pricing", "page"],
  ])("tells %s apart as a %s", (step, kind) => {
    expect(flowStepKind(step)).toBe(kind);
  });
});

describe("abbreviateStep", () => {
  it("keeps a name that fits", () => {
    expect(abbreviateStep("/pricing", 8)).toBe("/pricing");
  });

  it("keeps both ends of a long name around an ellipsis, within the length", () => {
    const short = abbreviateStep("/docs/getting-started/install", 16);

    expect(Array.from(short)).toHaveLength(16);
    expect(short).toBe("/docs/ge…install");
  });

  it("never splits a character in two", () => {
    expect(abbreviateStep("/café/über/日本語/ページ", 9)).toBe("/caf…/ページ");
  });
});
