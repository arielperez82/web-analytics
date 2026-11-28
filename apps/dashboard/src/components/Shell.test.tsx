// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { Shell } from "./Shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next-auth/react", () => ({ signOut: () => undefined }));

afterEach(() => {
  cleanup();
  removeFakeApi();
  window.localStorage.clear();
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
  it("keeps the theme choice out of the way until the account menu is opened", async () => {
    renderShell();

    const menu = await screen.findByRole("button", { name: "Account menu" });

    expect(screen.queryByRole("combobox", { name: "Theme" })).toBeNull();
    fireEvent.click(menu);
    const dialog = screen.getByRole("dialog", { name: "Account" });
    expect(within(dialog).getByRole("combobox", { name: "Theme" })).toBeTruthy();
    expect(within(dialog).getByText("viewer@example.com")).toBeTruthy();
  });

  it("keeps the account menu reachable when the sidebar is collapsed", async () => {
    window.localStorage.setItem("sidebar-collapsed", "true");
    renderShell();

    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));

    expect(screen.getByRole("combobox", { name: "Theme" })).toBeTruthy();
  });
});
