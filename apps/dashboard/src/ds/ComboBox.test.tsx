// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { ComboBox } from "./ComboBox";

afterEach(cleanup);

const Harness = ({ suggestions, seen }: { readonly suggestions: readonly string[] | ((value: string) => readonly string[]); readonly seen: string[] }) => {
  const [value, setValue] = useState("");
  const [arrived, setArrived] = useState<readonly string[]>([]);
  return (
    <form onSubmit={(event) => { event.preventDefault(); seen.push(`submitted ${value}`); }}>
      <ComboBox
        label="Page path"
        value={value}
        suggestions={typeof suggestions === "function" ? arrived : suggestions}
        placeholder="/pricing"
        onChange={(next) => {
          seen.push(next);
          setValue(next);
        }}
      />
      {typeof suggestions === "function" && (
        <button type="button" onClick={() => setArrived(suggestions(value))}>
          arrive
        </button>
      )}
    </form>
  );
};

const renderBox = (suggestions: readonly string[] | ((value: string) => readonly string[]) = ["/pricing", "/pricing/team"]) => {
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

  it("opens on suggestions that arrive after the typing, but not on ones that only repeat what was picked", async () => {
    const { input, user } = renderBox((value) => (value === "/pri" ? ["/pricing", "/pricing/team"] : [value]));
    const arrive = screen.getByRole("button", { name: "arrive" });

    await user.type(input, "/pri");
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.click(arrive);

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["/pricing", "/pricing/team"]);
    await user.keyboard("{ArrowDown}{Enter}");
    fireEvent.click(arrive);

    expect(input.value).toBe("/pricing");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("opens on suggestions that arrive after a value was typed in full, so it can still be picked", async () => {
    const { input, user } = renderBox((value) => [value]);

    await user.type(input, "/pricing/team");
    fireEvent.click(screen.getByRole("button", { name: "arrive" }));

    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["/pricing/team"]);
  });

  it("keeps a picked suggestion that was edited afterwards when the list is dismissed", async () => {
    const { input, user } = renderBox();

    await user.type(input, "/p{ArrowDown}{Enter}");
    expect(input.value).toBe("/pricing");
    await user.keyboard("-new{Escape}");
    await user.tab();

    expect(input.value).toBe("/pricing-new");
  });

  it("keeps the list open on a seen value typed in full, so a longer one can still be picked", async () => {
    const { input, user } = renderBox();

    await user.type(input, "/pricing");

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["/pricing", "/pricing/team"]);
    expect(screen.getAllByRole("option").map((option) => option.getAttribute("aria-selected"))).toEqual(["false", "false"]);
  });

  it("tells apart a suggestion picked from the list and the field being left", async () => {
    const events: string[] = [];
    const Picker = () => {
      const [value, setValue] = useState("");
      return (
        <>
          <ComboBox
            label="Source"
            value={value}
            suggestions={["google.com", "bing.com"]}
            onChange={setValue}
            onPick={(picked) => events.push(`picked ${picked}`)}
            onBlur={() => events.push(`left with ${value}`)}
          />
          <button type="button">elsewhere</button>
        </>
      );
    };
    render(<Picker />);
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Source" });

    await user.type(input, "b");
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    await user.clear(input);
    await user.type(input, "zz");
    await user.keyboard("{Escape}");
    await user.tab();

    expect(events).toEqual(["picked bing.com", "left with zz"]);
  });
});
