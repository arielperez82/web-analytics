// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Filters } from "@/lib/filters";
import { type ApiRow, installFakeApi, removeFakeApi } from "@/test/fake-api";

import { FilterMenu } from "./FilterMenu";

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const params = { date_from: "2026-11-10", date_to: "2026-11-16", domain: "a.example" };

const matching =
  (column: string, values: readonly string[]) =>
  (query: URLSearchParams): readonly ApiRow[] =>
    values
      .filter((value) => value.toLowerCase().includes((query.get("search") ?? "").toLowerCase()))
      .map((value, index) => ({ [column]: value, sessions: 90 - index }));

const routes = {
  top_sources: matching("referrer", ["google.com", "", "bing.com", "news.google.com"]),
  channels: matching("channel", ["Organic Search", "Direct"]),
  campaigns: matching("campaign", ["spring", "(none)", "50%off"]),
  top_locations: matching("location", ["ES", "FR"]),
  top_devices: matching("device", ["desktop", "mobile-ios"]),
  top_browsers: matching("browser", ["Chrome", "Safari"]),
};

type Options = {
  readonly includeBots?: boolean;
  readonly onIncludeBotsChange?: (include: boolean) => void;
};

const renderMenu = (
  filters: Filters = {},
  onChange: (filters: Filters) => void = () => undefined,
  { includeBots = false, onIncludeBotsChange = () => undefined }: Options = {},
) => {
  const api = installFakeApi(routes);
  render(
    <FilterMenu
      filters={filters}
      params={{ ...params, ...filters }}
      onChange={onChange}
      includeBots={includeBots}
      onIncludeBotsChange={onIncludeBotsChange}
    />,
  );
  return api;
};

const openMenu = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  return user;
};

const field = (label: string) => screen.getByRole<HTMLInputElement>("combobox", { name: label });

const offered = () => screen.queryAllByRole("option").map((option) => option.textContent);

describe("FilterMenu", () => {
  it("asks for nothing until it is opened and a field is used", async () => {
    const api = renderMenu();

    expect(screen.queryByRole("dialog", { name: "Filters" })).toBeNull();
    await openMenu();

    expect(api.requestsTo("top_locations")).toHaveLength(0);
  });

  it("has a field for each filter, the acquisition ones first", async () => {
    renderMenu();
    await openMenu();

    expect(within(screen.getByRole("dialog", { name: "Filters" })).getAllByRole("combobox")).toEqual(
      ["Source", "Channel", "Campaign", "Country", "Device", "Browser"].map(field),
    );
    expect(screen.queryByRole("combobox", { name: "Page" })).toBeNull();
  });

  it("offers the values the API finds for what is typed, busiest first, leaving out the visits that name none", async () => {
    const api = renderMenu();
    const user = await openMenu();

    await user.type(field("Source"), "GOO");

    await waitFor(() => expect(offered()).toEqual(["google.com", "news.google.com"]));
    const asked = api.requestsTo("top_sources").at(-1);
    expect(asked?.get("search")).toBe("GOO");
    expect(asked?.get("limit")).toBe("20");
  });

  it("offers the campaigns by campaign alone, without (none)", async () => {
    const api = renderMenu();
    const user = await openMenu();

    await user.click(field("Campaign"));

    await waitFor(() => expect(offered()).toEqual(["spring", "50%off"]));
    expect(api.requestsTo("campaigns").at(-1)?.get("dimensions")).toBe("campaign");
  });

  it("looks values up under the other filters but not its own", async () => {
    const api = renderMenu({ location: "ES", device: "desktop" });
    const user = await openMenu();

    await user.click(field("Country"));

    await waitFor(() => expect(api.requestsTo("top_locations").length).toBeGreaterThan(0));
    const asked = api.requestsTo("top_locations").at(-1);
    expect(asked?.get("location")).toBeNull();
    expect(asked?.get("device")).toBe("desktop");
  });

  it("filters by the value picked from the keyboard, keeping the other filters", async () => {
    const onChange = vi.fn();
    renderMenu({ device: "desktop" }, onChange);
    const user = await openMenu();

    await user.type(field("Country"), "f");
    await waitFor(() => expect(offered()).toEqual(["FR"]));
    await user.keyboard("{ArrowDown}{Enter}");

    expect(onChange).toHaveBeenCalledWith({ device: "desktop", location: "FR" });
  });

  it("shows the value in use, and takes no text the API did not list", async () => {
    const onChange = vi.fn();
    renderMenu({ source: "bing.com" }, onChange);
    const user = await openMenu();
    expect(field("Source").value).toBe("bing.com");

    await user.clear(field("Source"));
    await user.type(field("Source"), "made-up.example");
    await user.keyboard("{Escape}");
    await user.tab();

    expect(onChange).not.toHaveBeenCalled();
    if (screen.queryByRole("dialog", { name: "Filters" }) === null) await user.click(screen.getByRole("button", { name: /^Filters/ }));
    expect(field("Source").value).toBe("bing.com");
  });

  it("drops a filter when its field is emptied and left", async () => {
    const onChange = vi.fn();
    renderMenu({ location: "ES", device: "desktop" }, onChange);
    const user = await openMenu();

    await user.clear(field("Country"));
    await user.keyboard("{Escape}");
    await user.tab();

    expect(onChange).toHaveBeenCalledWith({ device: "desktop" });
  });

  it("counts the filters in use on its button", () => {
    renderMenu({ location: "ES", browser: "Chrome" });

    expect(within(screen.getByRole("button", { name: /^Filters/ })).getByText("2")).toBeTruthy();
  });

  it("keeps bots out until the viewer includes them", async () => {
    const onIncludeBotsChange = vi.fn();
    renderMenu({}, undefined, { onIncludeBotsChange });
    const user = await openMenu();

    const box = screen.getByRole("checkbox", { name: "Include bots" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    await user.click(box);

    expect(onIncludeBotsChange).toHaveBeenCalledWith(true);
  });

  it("shows bots as included, and counts that as a filter in use", async () => {
    renderMenu({ location: "ES" }, undefined, { includeBots: true });
    await openMenu();

    expect((screen.getByRole("checkbox", { name: "Include bots" }) as HTMLInputElement).checked).toBe(true);
    expect(within(screen.getByRole("button", { name: /^Filters/ })).getByText("2")).toBeTruthy();
  });
});
