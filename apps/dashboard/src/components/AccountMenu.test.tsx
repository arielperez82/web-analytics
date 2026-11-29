// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountMenu } from "./AccountMenu";

const signOut = vi.fn();
vi.mock("next-auth/react", () => ({ signOut: (options: unknown) => signOut(options) }));

afterEach(() => {
  cleanup();
  signOut.mockClear();
});

const renderMenu = (collapsed = false) => render(<AccountMenu email="viewer@example.com" collapsed={collapsed} />);

const trigger = () => screen.getByRole("button", { name: "Account menu" });

describe("AccountMenu", () => {
  it("shows only a small trigger until it is opened", () => {
    renderMenu();

    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("opens to the signed-in email, a link to settings and sign out, with no theme control", () => {
    renderMenu();

    fireEvent.click(trigger());

    const menu = screen.getByRole("dialog", { name: "Account" });
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(within(menu).getByText("viewer@example.com")).toBeTruthy();
    expect(within(menu).getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
    expect(within(menu).getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Theme" })).toBeNull();
  });

  it("closes once settings is chosen", () => {
    renderMenu();
    fireEvent.click(trigger());

    fireEvent.click(screen.getByRole("link", { name: "Settings" }));

    expect(screen.queryByRole("dialog", { name: "Account" })).toBeNull();
  });

  it("signs out to the login page", () => {
    renderMenu();
    fireEvent.click(trigger());

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(signOut).toHaveBeenCalledWith({ callbackUrl: "/login" });
  });

  it("closes on Escape and returns focus to the trigger", () => {
    renderMenu();
    fireEvent.click(trigger());

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Account" })).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("keeps the email beside the trigger when open and for screen readers only when collapsed", () => {
    renderMenu();
    expect(trigger().querySelector(".ds-sr")).toBeNull();
    cleanup();

    renderMenu(true);

    expect(trigger().querySelector(".ds-sr")?.textContent).toBe("viewer@example.com");
  });
});
