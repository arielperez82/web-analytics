// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PastedProjects } from "./PastedProjects";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const pasted = [
  { id: "pasted-00000001", name: "Northwind" },
  { id: "pasted-00000002", name: "Blog" },
];

const renderList = (status: number) => {
  const sent: string[] = [];
  const removed: string[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? "GET"} ${url}`);
    return Promise.resolve(new Response(null, { status }));
  });
  render(<PastedProjects projects={pasted} onRemoved={() => removed.push("removed")} />);
  return { sent, removed };
};

describe("PastedProjects", () => {
  it("removes the project that was chosen, and no other", async () => {
    const { sent, removed } = renderList(204);

    fireEvent.click(screen.getByRole("button", { name: "Remove Blog" }));

    await waitFor(() => expect(removed).toEqual(["removed"]));
    expect(sent).toEqual(["DELETE /api/projects?project=pasted-00000002"]);
  });

  it("says so when a project could not be removed", async () => {
    const { removed } = renderList(500);

    fireEvent.click(screen.getByRole("button", { name: "Remove Northwind" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Northwind could not be removed. Try again.");
    expect(removed).toEqual([]);
  });
});
