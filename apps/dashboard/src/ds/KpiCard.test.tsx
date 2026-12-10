// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { KpiCard } from "./KpiCard";

afterEach(() => {
  cleanup();
});

const explained = (props: Partial<Parameters<typeof KpiCard>[0]> = {}) =>
  render(
    <>
      <KpiCard
        label="Sessions"
        value="410"
        delta={<span>+7.89%</span>}
        tips={["Exact for small counts, within 1% for large ones."]}
        onSelect={() => undefined}
        selected={false}
        {...props}
      />
      <p>Elsewhere</p>
    </>,
  );

const card = () => screen.getByRole("button", { name: "Sessions" });
const info = () => screen.getByRole("button", { name: "About Sessions" });
const tip = () => screen.getByRole("tooltip", { hidden: true });
const describedBy = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);

describe("KpiCard", () => {
  it("is named by its label and described by its figure, unmarked, then its change alone", () => {
    explained({ tips: ["Unique people", "41.5% accepted tracking"] });

    expect(describedBy(card())).toEqual(["410", "+7.89%"]);
  });

  it("keeps its explanations hidden until its info icon is clicked", async () => {
    const user = userEvent.setup();
    explained();
    expect(tip().hidden).toBe(true);

    await user.click(info());

    expect(tip().hidden).toBe(false);
    expect(tip().textContent).toContain("within 1% for large ones");
    expect(info().getAttribute("aria-expanded")).toBe("true");
  });

  it("explains nothing to a pointer resting on the card or to focus on it", () => {
    vi.useFakeTimers();
    explained();

    fireEvent.mouseEnter(card());
    fireEvent.focus(card());
    vi.advanceTimersByTime(1000);
    vi.useRealTimers();

    expect(tip().hidden).toBe(true);
  });

  it("closes the explanation when the icon is clicked again", async () => {
    const user = userEvent.setup();
    explained();

    await user.click(info());
    await user.click(info());

    expect(tip().hidden).toBe(true);
    expect(info().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens from the keyboard with Enter or Space, and Escape closes it and leaves focus on the icon", async () => {
    const user = userEvent.setup();
    explained();
    info().focus();

    await user.keyboard("{Enter}");
    expect(tip().hidden).toBe(false);
    await user.keyboard("{Escape}");
    expect(tip().hidden).toBe(true);
    expect(document.activeElement).toBe(info());
    await user.keyboard(" ");
    expect(tip().hidden).toBe(false);
  });

  it("closes the explanation when the viewer clicks outside it", async () => {
    const user = userEvent.setup();
    explained();

    await user.click(info());
    await user.click(tip());
    expect(tip().hidden).toBe(false);
    await user.click(screen.getByText("Elsewhere"));

    expect(tip().hidden).toBe(true);
  });

  it("does not pick the card when its info icon is clicked", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    explained({ onSelect });

    await user.click(info());

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("nests no control inside another", () => {
    explained();

    expect(card().querySelector("button")).toBeNull();
    expect(info().closest("button")).toBe(info());
  });

  it("has no info icon and no explanation when it was given none", () => {
    explained({ tips: [] });

    expect(screen.queryByRole("button", { name: /^About/ })).toBeNull();
    expect(screen.queryByRole("tooltip", { hidden: true })).toBeNull();
    expect(describedBy(card())).toEqual(["410", "+7.89%"]);
  });

  it("can be picked, and says whether it is", () => {
    const onSelect = vi.fn();
    explained({ onSelect, selected: true });

    fireEvent.click(card());

    expect(onSelect).toHaveBeenCalledOnce();
    expect(card().getAttribute("aria-pressed")).toBe("true");
  });

  it("shows its label, figure and change on the card", () => {
    explained();

    expect(card().textContent).toContain("410");
    expect(card().textContent).toContain("+7.89%");
    expect(screen.getByText("Sessions", { selector: "span" })).toBeTruthy();
  });

  it("is a named group with its info icon, not a control, when it cannot be picked", async () => {
    const user = userEvent.setup();
    explained({ onSelect: undefined, selected: undefined });

    const group = screen.getByRole("group", { name: "Sessions" });
    await user.click(info());

    expect(screen.getAllByRole("button")).toEqual([info()]);
    expect(group.contains(tip())).toBe(true);
    expect(tip().hidden).toBe(false);
  });

  it("shows two explanations that happen to read the same", () => {
    explained({ tips: ["Same words", "Same words"] });

    expect(tip().querySelectorAll("small")).toHaveLength(2);
  });

  it("colours its figure by tone and says the tone in words to those who cannot see colour", () => {
    explained({ tone: "warn", toneWord: "needs improvement", tips: [] });

    const figure = screen.getByText("410", { selector: "strong" });
    expect(figure.getAttribute("data-tone")).toBe("warn");
    expect(describedBy(card())[0]).toBe("410 needs improvement");
    expect(screen.getByText("needs improvement").className).toContain("ds-sr");
  });

  it("leaves its figure uncoloured without a tone", () => {
    explained();

    expect(screen.getByText("410", { selector: "strong" }).hasAttribute("data-tone")).toBe(false);
  });
});
