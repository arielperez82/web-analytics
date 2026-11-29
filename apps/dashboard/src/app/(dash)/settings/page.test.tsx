// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import Page from "./page";

afterEach(cleanup);

describe("settings page", () => {
  it("offers the theme under an Appearance heading", () => {
    render(<Page />);

    expect(screen.getByRole("heading", { level: 2, name: "Appearance" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeTruthy();
  });
});
