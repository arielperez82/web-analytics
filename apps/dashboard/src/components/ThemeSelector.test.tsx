// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ThemeSelector } from "./ThemeSelector";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

const radio = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });

describe("ThemeSelector", () => {
  it("is a named radio group of system, light and dark, each with its own icon", () => {
    render(<ThemeSelector />);

    const group = screen.getByRole("radiogroup", { name: "Theme" });
    const shapes = ["System", "Light", "Dark"].map((name) => {
      const label = radio(name).closest("label");
      return label?.querySelector("svg[aria-hidden=true] path")?.getAttribute("d");
    });

    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    expect(shapes.every((shape) => typeof shape === "string" && shape.length > 0)).toBe(true);
    expect(new Set(shapes).size).toBe(3);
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
