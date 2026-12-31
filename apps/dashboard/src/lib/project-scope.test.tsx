// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectProvider } from "./project-scope";
import { useEndpoint } from "./use-endpoint";
import { useSeries } from "./use-series";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const Endpoint = () => {
  const { data, error, loading } = useEndpoint<{ name: string }>("domains", { days: "7" });
  return <p>{`${data?.[0]?.name ?? "none"} | ${error ?? "no error"} | ${loading ? "loading" : "settled"}`}</p>;
};

const Series = () => {
  const { series, error, loading } = useSeries({ days: "7" });
  return <p>{`${series?.sessions?.[0]?.label ?? "none"} | ${error ?? "no error"} | ${loading ? "loading" : "settled"}`}</p>;
};

const within = (id: string | undefined, child: ReactNode) => (
  <ProjectProvider value={{ id, goals: [], goalErrors: [] }}>{child}</ProjectProvider>
);

const row = (label: string) => ({ label, current: 1, previousLabel: null, previous: null });

const bodyFor = (project: string | null) => ({ data: [{ name: `${project} row` }], series: { sessions: [row(`${project} row`)] } });

const answer = (project: string | null) => new Response(JSON.stringify(bodyFor(project)));

const projectOf = (url: string) => new URL(url, "http://dashboard.test").searchParams.get("project");

const stubFetch = (respond: (project: string | null) => Promise<Response>) => {
  const asked: { readonly urls: string[] } = { urls: [] };
  vi.stubGlobal("fetch", (url: string) => {
    asked.urls.push(url);
    return respond(projectOf(url));
  });
  return asked;
};

describe.each([
  ["useEndpoint", <Endpoint key="endpoint" />],
  ["useSeries", <Series key="series" />],
])("%s within a project", (_name, reader) => {
  it("names the project in its request", async () => {
    const { urls } = stubFetch(async (project) => answer(project));

    render(within("acme", reader));

    await waitFor(() => expect(screen.getByText("acme row | no error | settled")).toBeTruthy());
    expect(urls.map(projectOf)).toEqual(["acme"]);
  });

  it("names none when the dashboard has a single project", async () => {
    const { urls } = stubFetch(async (project) => answer(project));

    render(within(undefined, reader));

    await waitFor(() => expect(screen.getByText("null row | no error | settled")).toBeTruthy());
    expect(urls[0]).not.toContain("project");
  });

  it("shows nothing of the last project from the moment another is chosen", async () => {
    stubFetch((project) => (project === "globex" ? new Promise(() => undefined) : Promise.resolve(answer(project))));
    const view = render(within("acme", reader));
    await waitFor(() => expect(screen.getByText("acme row | no error | settled")).toBeTruthy());

    view.rerender(within("globex", reader));

    expect(screen.getByText("none | no error | loading")).toBeTruthy();
  });

  it("shows nothing of the last project when the chosen one's request fails", async () => {
    stubFetch(async (project) =>
      project === "globex" ? new Response(JSON.stringify({ error: "warehouse down" }), { status: 502 }) : answer(project),
    );
    const view = render(within("acme", reader));
    await waitFor(() => expect(screen.getByText("acme row | no error | settled")).toBeTruthy());

    view.rerender(within("globex", reader));

    await waitFor(() => expect(screen.getByText("none | warehouse down | settled")).toBeTruthy());
  });
});
