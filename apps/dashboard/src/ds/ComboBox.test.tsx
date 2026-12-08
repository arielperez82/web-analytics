// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { ComboBox } from "./ComboBox";

afterEach(cleanup);

const Harness = ({ suggestions, seen }: { readonly suggestions: readonly string[]; readonly seen: string[] }) => {
  const [value, setValue] = useState("");
  return (
    <form onSubmit={(event) => { event.preventDefault(); seen.push(`submitted ${value}`); }}>
      <ComboBox
        label="Page path"
        value={value}
        suggestions={suggestions}
        placeholder="/pricing"
        onChange={(next) => {
          seen.push(next);
          setValue(next);
        }}
      />
    </form>
  );
};

const renderBox = (suggestions: readonly string[] = ["/pricing", "/pricing/team"]) => {
  const seen: string[] = [];
  render(<Harness suggestions={suggestions} seen={seen} />);
  return { seen, user: userEvent.setup(), input: screen.getByRole<HTMLInputElement>("combobox", { name: "Page path" }) };
};

describe("ComboBox", () => {
  it("is a combobox named by its label alone", () => {
    const { input } = renderBox();

    expect(input.placeholder).toBe("/pricing");
    expect(input.getAttribute("aria-expanded")).toBe("false");
  });

  it("lists the suggestions while typing and takes the one picked from the keyboard", async () => {
    const { input, user } = renderBox();

    await user.type(input, "/p");
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual(["/pricing", "/pricing/team"]);

    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

    expect(input.value).toBe("/pricing/team");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps what was typed when it is not among the suggestions", async () => {
    const { input, user, seen } = renderBox();

    await user.type(input, "/brand-new");
    await user.keyboard("{Escape}");
    await user.tab();

    expect(input.value).toBe("/brand-new");
    expect(seen.at(-1)).toBe("/brand-new");
  });

  it("leaves Enter to the form while no suggestions are open", async () => {
    const { input, user, seen } = renderBox([]);

    await user.type(input, "/x{Enter}");

    expect(seen.filter((entry) => entry.startsWith("submitted"))).toEqual(["submitted /x"]);
  });

  it("leaves Enter to the form while suggestions are open but none is highlighted", async () => {
    const { input, user, seen } = renderBox();

    await user.type(input, "/pri");
    expect(screen.getByRole("listbox")).toBeTruthy();
    await user.keyboard("{Enter}");

    expect(seen.filter((entry) => entry.startsWith("submitted"))).toEqual(["submitted /pri"]);
  });

  it("takes a highlighted suggestion on Enter without sending the form", async () => {
    const { input, user, seen } = renderBox();

    await user.type(input, "/pri{ArrowDown}{Enter}");

    expect(input.value).toBe("/pricing");
    expect(seen).not.toContain("submitted /pricing");
  });
});
