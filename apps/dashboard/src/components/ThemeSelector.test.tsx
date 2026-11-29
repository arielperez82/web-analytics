// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ThemeSelector } from "./ThemeSelector";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

const radio = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });

describe("ThemeSelector", () => {
  it("is a named radio group of system, light and dark, one icon each", () => {
    render(<ThemeSelector />);

    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect([radio("System"), radio("Light"), radio("Dark")]).toHaveLength(3);
    expect(document.querySelectorAll("svg[aria-hidden=true]")).toHaveLength(3);
  });

  it("starts on system", () => {
    render(<ThemeSelector />);

    expect(radio("System").checked).toBe(true);
    expect(radio("Dark").checked).toBe(false);
  });

  it("applies and remembers the theme that is picked", () => {
    render(<ThemeSelector />);

    fireEvent.click(radio("Dark"));

    expect(radio("Dark").checked).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem("theme")).toBe("dark");
  });

  it("shows the saved theme as picked", () => {
    window.localStorage.setItem("theme", "light");

    render(<ThemeSelector />);

    expect(radio("Light").checked).toBe(true);
  });
});
