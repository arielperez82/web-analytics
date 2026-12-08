import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./globals.css", import.meta.url)), "utf8");
const dsCss = readFileSync(fileURLToPath(new URL("../ds/components.css", import.meta.url)), "utf8");
const layout = readFileSync(fileURLToPath(new URL("./layout.tsx", import.meta.url)), "utf8");

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const ruleFor = (selector: string, source: string = css): string => {
  const match = new RegExp(`(?:^|[}\\n])(${escapeRegExp(selector)}\\{[^}]*)`).exec(source);
  if (!match?.[1]) throw new Error(`globals.css has no rule for ${selector}`);
  return match[1];
};

describe("the design system foundation", () => {
  it("keeps a breakdown change chip small and on one line", () => {
    expect(ruleFor("td.change .ds-badge")).toContain("font-size:11px");
    expect(ruleFor("td.change .ds-badge")).toContain("white-space:nowrap");
  });

  it("keeps a key figure's change chip small and on one line, so it does not wrap", () => {
    expect(ruleFor(".kpi .ds-badge")).toContain("font-size:11px");
    expect(ruleFor(".kpi .ds-badge")).toContain("white-space:nowrap");
  });

  it("keeps the page in context as written, in the text colour, wrapping a long path rather than widening a phone page", () => {
    expect(ruleFor("h2.section code.page-in-context")).toContain("text-transform:none");
    expect(ruleFor("h2.section code.page-in-context")).toContain("color:var(--text)");
    expect(ruleFor("h2.section code.page-in-context")).toContain("overflow-wrap:anywhere");
  });

  it("keeps the words for screen readers inside a scrolling table's own box, so a phone page never scrolls sideways", () => {
    expect(ruleFor(".table-scroll")).toContain("overflow-x:auto");
    expect(ruleFor(".table-scroll")).toContain("position:relative");
  });

  it("sets breakdown rows a little smaller than the rest of the panel", () => {
    expect(ruleFor(".breakdowns td")).toContain("font-size:12.5px");
  });

  it("scrolls the conversion flow sideways within its own box, so a phone page never does", () => {
    expect(ruleFor(".flow-box")).toContain("overflow-x:auto");
    expect(ruleFor(".flow-box")).toContain("max-width:100%");
    expect(ruleFor(".flow-box")).toContain("contain:inline-size");
  });

  it("colours the conversion flow from the theme tokens alone", () => {
    const flowRules = css.split("\n").filter((line) => line.startsWith(".flow"));
    expect(flowRules.length).toBeGreaterThan(0);
    expect(flowRules.join("\n")).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });

  it("sets text in Inter, the design system face", () => {
    expect(layout).toContain("Inter");
    expect(ruleFor("body")).toContain("var(--font-sans)");
  });

  it("opens the account menu upward from the sidebar foot, in the text colour", () => {
    expect(ruleFor(".account-menu .account-popover")).toContain("bottom:100%");
    expect(ruleFor(".account-menu .account-popover")).toContain("top:auto");
    expect(ruleFor(".account-menu .account-popover")).toContain("color:var(--text)");
  });

  it("marks the chosen theme icon with the accent and shows keyboard focus on its option", () => {
    expect(ruleFor(".theme-option:has(input:checked)")).toContain("background:var(--accent-soft)");
    expect(ruleFor(".theme-option:has(input:checked)")).toContain("color:var(--accent-text)");
    expect(ruleFor(".theme-option:has(input:focus-visible)")).toContain("outline:2px solid var(--focus-ring)");
  });

  it("pins the account menu under the top bar on a phone, clear of the clipping bar", () => {
    expect(css).toMatch(/@media \(max-width:640px\)\{[^@]*\n\.account-menu \.account-popover\{[^}]*position:fixed/);
  });

  it("gives theme options a 44px touch target on phones and touch screens", () => {
    expect(css).toMatch(/@media \(max-width:640px\),\(pointer:coarse\)\{[^@]*\n\.theme-option\{[^}]*height:44px/);
  });

  it("lays a setting out as its name beside its control", () => {
    expect(ruleFor(".setting")).toContain("justify-content:space-between");
  });

  it("keeps the account trigger quiet: a small initial, with a long email ellipsized", () => {
    expect(ruleFor(".account-trigger")).toContain("background:none");
    expect(ruleFor(".account-initial")).toContain("border-radius:50%");
    expect(ruleFor(".account-email")).toContain("text-overflow:ellipsis");
  });

  it("colours links with a theme token, never the browser default blue", () => {
    expect(ruleFor("a")).toContain("color:var(--accent-text)");
  });

  it("draws cards and panels with the 14px radius", () => {
    expect(ruleFor(".card")).toContain("border-radius:14px");
    expect(ruleFor(".panel")).toContain("border-radius:14px");
  });

  it("draws controls with the 9px pill radius at the 36px target", () => {
    const controls = ruleFor("select,button,input");
    expect(controls).toContain("border-radius:9px");
    expect(controls).toContain("min-height:36px");
  });

  it("keeps ranked table rows on one line, ellipsizing the middle of a long label", () => {
    expect(ruleFor(".text")).not.toContain("word-break");
    expect(ruleFor(".text")).toContain("white-space:nowrap");
    expect(ruleFor(".text-head")).toContain("text-overflow:ellipsis");
    expect(ruleFor(".text-head")).toContain("overflow:hidden");
    expect(ruleFor(".text-tail")).toContain("flex:none");
    expect(ruleFor(".text-head")).toContain("white-space:pre");
    expect(ruleFor(".text-tail")).toContain("white-space:pre");
    expect(ruleFor("td.label")).toContain("max-width:0");
  });

  it("lays the overview Speed reading out on one row: figure, change, then rating", () => {
    expect(ruleFor(".vital.inline", dsCss)).toContain("grid-template-columns:auto minmax(0,1fr) auto");
    expect(ruleFor(".vital.inline>.delta", dsCss)).toContain("grid-column:auto");
  });

  it("shows the page title at 24px", () => {
    expect(ruleFor(".page-head h1")).toContain("font-size:24px");
  });
});
