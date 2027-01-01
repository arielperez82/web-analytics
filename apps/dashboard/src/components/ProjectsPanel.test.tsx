// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ProjectsPanel } from "./ProjectsPanel";

afterEach(cleanup);

const configured = { id: "blog", name: "Blog", goals: [], goalErrors: [] };
const pasted = { ...configured, id: "pasted-1a2b3c4d", name: "Northwind", pasted: true as const };

describe("ProjectsPanel", () => {
  it("offers the form, and only the projects that can be removed here", () => {
    render(<ProjectsPanel projects={[configured, pasted]} />);

    expect(screen.getByRole("button", { name: "Add project" })).toBeTruthy();
    expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual(["NorthwindRemove"]);
  });

  it("says what is wrong with the settings in place of a form that could add nothing", () => {
    render(<ProjectsPanel projects={[]} problem="DASHBOARD_PROJECTS is not valid JSON" />);

    expect(screen.getByRole("alert").textContent).toBe("DASHBOARD_PROJECTS is not valid JSON");
    expect(screen.queryByRole("button", { name: "Add project" })).toBeNull();
  });
});
