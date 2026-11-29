// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { Shell } from "./Shell";

const location = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next-auth/react", () => ({ signOut: () => undefined }));

afterEach(() => {
  cleanup();
  removeFakeApi();
  window.localStorage.clear();
  location.pathname = "/";
});

const renderShell = () => {
  installFakeApi({ tenants: [], domains: [], current_visitors: [] });
  render(
    <Shell email="viewer@example.com">
      <p>page</p>
    </Shell>,
  );
};

describe("Shell", () => {
  it("keeps settings and sign out behind the account menu, reachable when the sidebar is collapsed", async () => {
    window.localStorage.setItem("sidebar-collapsed", "true");
    renderShell();

    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));

    expect(screen.getByRole("navigation", { name: "Main" }).getAttribute("data-collapsed")).toBe("true");
    const dialog = screen.getByRole("dialog", { name: "Account" });
    expect(within(dialog).getByRole("link", { name: "Settings" })).toBeTruthy();
    expect(within(dialog).getByText("viewer@example.com")).toBeTruthy();
  });

  it("shows the report filters and range controls on the overview", async () => {
    renderShell();

    expect(await screen.findByRole("button", { name: /Filters/ })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Compare to" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Quick ranges" })).toBeTruthy();
  });

  it("titles the settings page and leaves out the report filters and range controls", async () => {
    location.pathname = "/settings";
    renderShell();

    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Filters/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Compare to" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Quick ranges" })).toBeNull();
    expect(screen.queryByText("Showing all traffic.")).toBeNull();
  });
});
