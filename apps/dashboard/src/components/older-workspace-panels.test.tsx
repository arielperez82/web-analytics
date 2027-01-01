// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardState } from "@/lib/dashboard-state";
import type { Goal } from "@/lib/goals";
import type { PublicProject } from "@/lib/projects";
import { reportBySlug } from "@/lib/reports";
import { type ApiRow, failOnce, installFakeApi, lackReports, removeFakeApi } from "@/test/fake-api";

import { CampaignsTable } from "./CampaignsTable";
import { ConversionFlow } from "./ConversionFlow";
import { ConversionPathsReport } from "./ConversionPathsReport";
import { ConversionsPanel } from "./ConversionsPanel";
import { EdgePagesTable } from "./EdgePagesTable";
import { FunnelReport } from "./FunnelReport";
import { Kpis } from "./Kpis";
import { OverviewSpeed } from "./OverviewSpeed";
import { PageJourneys } from "./PageJourneys";
import { RankedTable } from "./RankedTable";
import { Shell } from "./Shell";
import { SpeedInsights } from "./SpeedInsights";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next-auth/react", () => ({ signOut: () => undefined }));

afterEach(() => {
  cleanup();
  removeFakeApi();
});

const TOO_OLD = "the workspace is too old";
const GOAL: Goal = { name: "Signup", path: "/thanks" };
const params = { date_from: "2026-11-10", date_to: "2026-11-16" };
const state: DashboardState = { range: { days: 7 }, filters: {}, steps: '[{"path":"/"},{"event":"signup"}]' };
const report = reportBySlug("locations");
if (report === undefined) throw new Error("no locations report");
const ignore = (): void => undefined;

const COUNTS: ApiRow = { known_visitors: 1, anonymous_visitors: 2, sessions: 3 };
const ENGAGEMENT: ApiRow = { pageviews: 4, avg_session_sec: 5, bounce_rate_percent: 6 };
const POINTS: readonly ApiRow[] = [{ label: "2026-11-10", current: 3, previousLabel: null, previous: null }];

const SPEED_REPORTS = ["web_vitals_score", "web_vitals_score_series", "web_vitals_score_metrics", "web_vitals_score_breakdown"];

const PANELS: readonly (readonly [string, readonly string[], ReactNode])[] = [
  ["a ranked table", [report.endpoint], <RankedTable key="p" report={report} state={state} params={params} />],
  ["the campaigns table", ["campaigns"], <CampaignsTable key="p" state={state} params={params} onChange={ignore} />],
  ["the entry pages", ["entry_pages"], <EdgePagesTable key="p" edge="entry" state={state} params={params} />],
  ["the page journeys", ["paths_to_page"], <PageJourneys key="p" direction="to" page="/pricing" params={params} />],
  ["a funnel", ["funnel"], <FunnelReport key="p" onChange={ignore} state={state} params={params} />],
  ["the conversion flow", ["conversion_flows"], <ConversionFlow key="p" goal={GOAL} depth={3} params={params} />],
  ["the conversion paths", ["conversion_paths", "conversion_flows"], <ConversionPathsReport key="p" goals={[GOAL]} goalErrors={[]} state={state} params={params} onChange={ignore} />],
  ["a goal", ["conversions", "conversion_summary"], <ConversionsPanel key="p" goal={GOAL} params={params} />],
  ["the overview speed", ["web_vitals_current"], <OverviewSpeed key="p" state={state} params={params} />],
  ["the speed insights", SPEED_REPORTS, <SpeedInsights key="p" params={params} />],
  ["the key figures", ["visitor_counts", "engagement", "web_vitals_score", "series"], <Kpis key="p" state={state} params={params} onChange={ignore} />],
];

describe("a workspace without a report", () => {
  it.each(PANELS)("is explained by %s, with no retry, failure or claim of no data", async (_name, endpoints, panel) => {
    installFakeApi({});
    lackReports(endpoints, TOO_OLD);

    render(panel);

    expect((await screen.findAllByText(new RegExp(TOO_OLD))).length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(screen.queryByText("Loading")).toBeNull());
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByText(/Could not load/)).toBeNull();
    expect(screen.queryByText(/No data for this range/)).toBeNull();
  });
});

describe("a screen where only some reports are missing", () => {
  const keyFigures = () => installFakeApi({ visitor_counts: [COUNTS], engagement: [ENGAGEMENT], web_vitals_score: [], series: POINTS });
  const kpis = <Kpis state={state} params={params} onChange={ignore} />;

  it("names the figure that is missing and keeps the others", async () => {
    keyFigures();
    lackReports(["web_vitals_score"], TOO_OLD);

    render(kpis);

    expect(await screen.findByText(`Speed score: ${TOO_OLD}`)).toBeTruthy();
    const figures = within(screen.getByRole("group", { name: "Key figures" }));
    expect(await figures.findByText("3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows a missing figure as unknown rather than as nothing", async () => {
    keyFigures();
    lackReports(["visitor_counts", "engagement"], TOO_OLD);

    render(kpis);

    await screen.findByText(new RegExp(`Visitors and sessions: ${TOO_OLD}`));
    const figures = within(screen.getByRole("group", { name: "Key figures" }));
    expect(figures.queryAllByText(/^0/)).toEqual([]);
  });

  it("still reports another figure's failure, and its retry asks only for that one", async () => {
    keyFigures();
    failOnce("engagement");
    lackReports(["web_vitals_score"], TOO_OLD);

    render(kpis);

    expect(await screen.findByText(/Could not load this: warehouse down/)).toBeTruthy();
    expect(await screen.findByText(`Speed score: ${TOO_OLD}`)).toBeTruthy();
    screen.getByRole("button", { name: "Retry" }).click();
    await vi.waitFor(() => expect(screen.queryByText(/warehouse down/)).toBeNull());
    expect(screen.getByText(`Speed score: ${TOO_OLD}`)).toBeTruthy();
  });

  it("shows a goal's channels without a headline of no conversions when only the summary is missing", async () => {
    installFakeApi({ conversions: [{ channel: "Paid", sessions: 10, denominator: 10, conversions: 9, conversion_rate_percent: 90 }] });
    lackReports(["conversion_summary"], TOO_OLD);

    render(<ConversionsPanel goal={GOAL} params={params} />);

    expect(await screen.findByText("Paid")).toBeTruthy();
    expect(await screen.findByText(TOO_OLD)).toBeTruthy();
    expect(screen.queryByText("0")).toBeNull();
  });
});

describe("the frame around the reports on an older workspace", () => {
  const projects: readonly PublicProject[] = [{ id: "default", name: "Default", goals: [], goalErrors: [] }];
  const renderShell = (missing: string) => {
    installFakeApi({ tenants: [{ tenant_id: "acme" }], domains: [], current_visitors: [{ sessions: 7 }] });
    lackReports([missing], TOO_OLD);
    render(
      <Shell email="viewer@example.com" projects={projects}>
        <p>page</p>
      </Shell>,
    );
  };

  it("leaves out the online count rather than saying nobody is online", async () => {
    renderShell("current_visitors");

    await screen.findByText("page");
    await vi.waitFor(() => expect(screen.queryByText(/online now/)).toBeNull());
  });

  it("says the tenants cannot be listed rather than that none have sent data", async () => {
    renderShell("tenants");

    expect(await screen.findByText(new RegExp(TOO_OLD))).toBeTruthy();
    expect(screen.queryByText(/No tenants have sent data/)).toBeNull();
  });
});
