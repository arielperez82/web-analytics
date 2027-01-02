// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useProject } from "@/lib/project-scope";
import type { PublicProject } from "@/lib/projects";
import { installFakeApi, removeFakeApi } from "@/test/fake-api";

import { Shell } from "./Shell";

const location = vi.hoisted(() => ({ pathname: "/", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(location.search),
}));
const signOut = vi.hoisted(() => vi.fn());
vi.mock("next-auth/react", () => ({ signOut }));

afterEach(() => {
  cleanup();
  removeFakeApi();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  location.pathname = "/";
  location.search = "";
});

const project = (id: string, name: string): PublicProject => ({ id, name, goals: [{ name: `${name} signup`, path: "/done" }], goalErrors: [] });

const single = [project("default", "Default")];

const several = [project("acme", "Acme"), project("globex", "Globex")];

const Goals = () => <p>{useProject().goals.map(({ name }) => name).join()}</p>;

const renderShell = (loaded: { readonly projects?: readonly PublicProject[]; readonly projectsError?: string } = {}) => {
  const api = installFakeApi({ tenants: [], domains: [], current_visitors: [] });
  render(
    <Shell email="viewer@example.com" projects={single} {...loaded}>
      <p>page</p>
      <Goals />
    </Shell>,
  );
  return api;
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

  it("puts the dates and filters on the first row and the comparison on the second", async () => {
    renderShell();

    const filters = await screen.findByRole("button", { name: /Filters/ });
    const dates = screen.getByRole("group", { name: "Quick ranges" });
    const compare = screen.getByRole("group", { name: "Compare to" });
    const rowOf = (element: HTMLElement) => element.closest("[data-controls-row]");
    expect(rowOf(dates)).not.toBeNull();
    expect(rowOf(filters)).toBe(rowOf(dates));
    expect(rowOf(compare)).not.toBe(rowOf(dates));
    expect(rowOf(dates)?.compareDocumentPosition(rowOf(compare) as Element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("puts the dates before the filters on the first row", async () => {
    renderShell();

    const filters = await screen.findByRole("button", { name: /Filters/ });
    const dates = screen.getByRole("group", { name: "Quick ranges" });
    expect(dates.compareDocumentPosition(filters)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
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
  it("titles a page's own screen with the page, and leads away from it without the page, keeping the settings", async () => {
    location.pathname = "/reports/paths";
    location.search = "domain=a.example&location=FR&page=%2Fpricing";
    renderShell();

    expect(await screen.findByRole("heading", { level: 1, name: "/pricing" })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main" });
    for (const name of ["Overview", "Pages", "Funnels", "Conversion paths", "Speed Insights"]) {
      const href = within(nav).getByRole("link", { name }).getAttribute("href") ?? "";
      expect(href).not.toContain("page=");
      expect(href).toContain("domain=a.example");
      expect(href).toContain("location=FR");
    }
  });

  it("offers Pages right after Overview, leading to the full list of pages with the dashboard settings", async () => {
    location.search = "domain=a.example&location=FR&days=30";
    renderShell();

    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Overview", "Pages", "Funnels", "Conversion paths", "Speed Insights"]);
    const pages = await within(nav).findByRole("link", { name: "Pages" });
    expect(pages).toHaveProperty("pathname", "/reports/pages");
    expect(pages.getAttribute("href")).toContain("domain=a.example");
    expect(pages.getAttribute("href")).toContain("location=FR");
    expect(pages.getAttribute("href")).toContain("days=30");
  });

  const currentIn = (nav: HTMLElement) =>
    within(nav).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent);

  it.each([
    ["/reports/pages", ""],
    ["/reports/paths", "page=%2Fpricing"],
    ["/reports/paths", ""],
  ])("marks Pages, and only Pages, as current on %s with \"%s\"", async (pathname, search) => {
    location.pathname = pathname;
    location.search = search;
    renderShell();

    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(currentIn(nav)).toEqual(["Pages"]);
  });

  it.each(["/", "/reports/sources", "/reports/channels", "/reports/campaigns", "/reports/locations", "/reports/devices", "/reports/browsers", "/reports/entry-pages", "/reports/exit-pages"])(
    "marks Overview, and only Overview, as current on %s",
    async (pathname) => {
      location.pathname = pathname;
      renderShell();

      const nav = await screen.findByRole("navigation", { name: "Main" });
      expect(currentIn(nav)).toEqual(["Overview"]);
    },
  );

  it.each(["/reports/pages", "/reports/paths"])("titles %s Pages while no page is chosen", async (pathname) => {
    location.pathname = pathname;
    renderShell();

    expect(await screen.findByRole("heading", { level: 1, name: "Pages" })).toBeTruthy();
  });

  it.each(["/", "/reports/paths", "/funnels"])("names each filter chip by what it filters, and never makes a chip of the chosen page on %s", async (pathname) => {
    location.pathname = pathname;
    location.search = "location=FR&page=%2Fpricing";
    renderShell();

    const chips = await screen.findAllByRole("button", { name: / ×$/ });
    expect(chips.map((chip) => chip.textContent)).toEqual(["Country: FR ×"]);
  });

  it("counts the visitors online now under every filter, and on a page's screen only those on the page", async () => {
    location.pathname = "/reports/paths";
    location.search = "tenant=acme&page=%2Fpricing&source=google.com&channel=Email&campaign=spring&location=FR&device=desktop&browser=chrome&bots=1";
    const api = renderShell();

    await waitFor(() => expect(api.requestsTo("current_visitors").length).toBeGreaterThan(0));
    const query = api.requestsTo("current_visitors").at(-1);
    expect(Object.fromEntries(["page", "source", "channel", "campaign", "location", "device", "browser", "include_bots"].map((key) => [key, query?.get(key)]))).toEqual({
      page: "/pricing",
      source: "google.com",
      channel: "Email",
      campaign: "spring",
      location: "FR",
      device: "desktop",
      browser: "chrome",
      include_bots: "1",
    });
  });

  it("names the source, channel and campaign chips the way the other filters are named", async () => {
    location.pathname = "/";
    location.search = "campaign=50%25off&channel=Organic+Search&source=google.com&location=FR";
    renderShell();

    const chips = await screen.findAllByRole("button", { name: / ×$/ });
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "Source: google.com ×",
      "Channel: Organic Search ×",
      "Campaign: 50%off ×",
      "Country: FR ×",
    ]);
  });

  it("titles the funnels page, marks its sidebar entry and offers the comparison", async () => {
    location.pathname = "/funnels";
    renderShell();

    expect(await screen.findByRole("heading", { level: 1, name: "Funnels" })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Funnels" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "Overview" }).getAttribute("aria-current")).toBeNull();
    expect(screen.getByRole("group", { name: "Compare to" })).toBeTruthy();
  });
});

describe("Shell with several projects", () => {
  const picker = () => screen.findByRole<HTMLSelectElement>("combobox", { name: "Project" });

  const namedBy = (api: ReturnType<typeof renderShell>, endpoint: string) => [
    ...new Set(api.requestsTo(endpoint).map((query) => query.get("project"))),
  ];

  it("offers no picker, and names no project, when there is only one", async () => {
    const api = renderShell();

    await waitFor(() => expect(api.requestsTo("tenants").length).toBeGreaterThan(0));
    expect(screen.queryByRole("combobox", { name: "Project" })).toBeNull();
    expect(namedBy(api, "tenants")).toEqual([null]);
  });

  it("starts on the first project and lists them all by name", async () => {
    location.search = "tenant=t";
    const api = renderShell({ projects: several });

    const select = await picker();
    expect(select.value).toBe("acme");
    expect([...select.options].map((option) => option.textContent)).toEqual(["Acme", "Globex"]);
    await waitFor(() => expect(namedBy(api, "domains")).toEqual(["acme"]));
    expect(namedBy(api, "tenants")).toEqual(["acme"]);
    expect(namedBy(api, "current_visitors")).toEqual(["acme"]);
  });

  it("opens on the project in the URL, with that project's goals", async () => {
    location.search = "project=globex&tenant=t";
    const api = renderShell({ projects: several });

    expect((await picker()).value).toBe("globex");
    expect(await screen.findByText("Globex signup")).toBeTruthy();
    await waitFor(() => expect(namedBy(api, "domains")).toEqual(["globex"]));
  });

  it("puts the chosen project in the URL without the last one's domain and filters", async () => {
    location.search = "days=30&domain=a.example&location=FR&tenant=t&tz=UTC";
    renderShell({ projects: several });

    fireEvent.change(await picker(), { target: { value: "globex" } });

    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({ days: "30", project: "globex", tz: "UTC" });
  });

  it("says so when the URL names a project it does not have, asks for nothing, and leaves the picker to choose one", async () => {
    location.search = "project=initech";
    const api = renderShell({ projects: several });

    expect((await screen.findByRole("alert")).textContent).toBe("This dashboard has no project called initech.");
    expect(api.requestsTo("tenants")).toHaveLength(0);
    expect(api.requestsTo("domains")).toHaveLength(0);
    expect(screen.queryByText("page")).toBeNull();
    const select = await picker();
    expect(select.selectedOptions[0]?.textContent).toBe("Choose a project");
    fireEvent.change(select, { target: { value: "acme" } });
    expect(new URLSearchParams(window.location.search).get("project")).toBe("acme");
  });

  it("names a pasted project in every request even when it is the only one, and shows which it is", async () => {
    location.search = "tenant=t";
    const api = renderShell({ projects: [{ ...project("pasted-1a2b3c4d", "Northwind"), pasted: true }] });

    expect((await picker()).selectedOptions[0]?.textContent).toBe("Northwind");
    await waitFor(() => expect(namedBy(api, "domains")).toEqual(["pasted-1a2b3c4d"]));
    expect(namedBy(api, "tenants")).toEqual(["pasted-1a2b3c4d"]);
  });

  it("explains a link to a pasted project that is no longer there", async () => {
    location.search = "project=pasted-1a2b3c4d";
    renderShell({ projects: several });

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This project was pasted in for an earlier sign-in, or by someone else. Add it again to see it.",
    );
  });

  it("leads to adding a project from the account menu", async () => {
    renderShell();

    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));

    expect(screen.getByRole("link", { name: "Add or remove projects" }).getAttribute("href")).toBe("/projects");
  });

  it("forgets pasted projects before signing out, and signs out even when that fails", async () => {
    renderShell();
    const done: string[] = [];
    signOut.mockImplementation(() => done.push("signed out"));
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      done.push(`${init?.method ?? "GET"} ${url}`);
      return Promise.reject(new Error("offline"));
    });

    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(done).toContain("signed out"));
    expect(done.filter((step) => !step.startsWith("GET"))).toEqual(["DELETE /api/projects", "signed out"]);
  });

  it("signs out only once the pasted projects are gone, since leaving the page would cut that short", async () => {
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));
    const forgetting = Promise.withResolvers<Response>();
    vi.stubGlobal("fetch", () => forgetting.promise);
    signOut.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(signOut).not.toHaveBeenCalled();

    forgetting.resolve(new Response(null, { status: 204 }));
    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  });

  it("shows what is wrong with the project settings instead of any figures", async () => {
    const api = renderShell({ projects: [], projectsError: "Project acme needs a tenant" });

    expect((await screen.findByRole("alert")).textContent).toBe("Project acme needs a tenant");
    expect(api.requestsTo("tenants")).toHaveLength(0);
    expect(screen.queryByText("page")).toBeNull();
  });

  it("keeps the project on the way to settings", async () => {
    location.search = "project=globex";
    renderShell({ projects: several });

    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));

    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings?project=globex");
  });
});
