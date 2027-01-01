// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useEndpoint } from "./use-endpoint";
import { useSeries } from "./use-series";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Asked = { readonly source?: string };

const Endpoint = ({ source }: Asked) => {
  const { data, error, unsupported, loading } = useEndpoint<{ name: string }>("pages", { source });
  return <p>{JSON.stringify({ figures: data?.[0]?.name, error, unsupported, loading })}</p>;
};

const Series = ({ source }: Asked) => {
  const { series, error, unsupported, loading } = useSeries({ source });
  return <p>{JSON.stringify({ figures: series?.sessions?.[0]?.label, error, unsupported, loading })}</p>;
};

const LOADED = {
  data: [{ name: "all sources" }],
  series: { sessions: [{ label: "all sources", current: 1, previousLabel: null, previous: null }] },
};

const answerBySource = (status: number, error: string) =>
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("source=google")
      ? new Response(JSON.stringify({ error }), { status })
      : new Response(JSON.stringify(LOADED), { status: 200 }),
  );

describe.each([
  ["useEndpoint", Endpoint],
  ["useSeries", Series],
])("%s when the workspace cannot answer", (_name, Harness) => {
  it("drops the figures it had, so none is read under a question they do not answer", async () => {
    answerBySource(501, "too old");
    const view = render(<Harness />);
    await screen.findByText(JSON.stringify({ figures: "all sources", loading: false }));

    view.rerender(<Harness source="google" />);

    expect(await screen.findByText(JSON.stringify({ unsupported: "too old", loading: false }))).toBeTruthy();
  });

  it("shows figures again once the question is one it can answer", async () => {
    answerBySource(501, "too old");
    const view = render(<Harness source="google" />);
    await screen.findByText(JSON.stringify({ unsupported: "too old", loading: false }));

    view.rerender(<Harness />);

    expect(await screen.findByText(JSON.stringify({ figures: "all sources", loading: false }))).toBeTruthy();
  });

  it("keeps the last figures when the request merely failed", async () => {
    answerBySource(502, "Upstream error");
    const view = render(<Harness />);
    await screen.findByText(JSON.stringify({ figures: "all sources", loading: false }));

    view.rerender(<Harness source="google" />);

    expect(await screen.findByText(JSON.stringify({ figures: "all sources", error: "Upstream error", loading: false }))).toBeTruthy();
  });
});
