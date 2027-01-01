"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { PageHeader } from "@/ds/PageHeader";
import { SidebarNav, type SidebarNavProps } from "@/ds/SidebarNav";
import { DEFAULT_DAYS, hrefFor, inProject, withoutPage } from "@/lib/dashboard-state";
import { activeFilters, FILTER_TITLE, toggleFilter } from "@/lib/filters";
import { isPastedId } from "@/lib/pasted-id";
import { ProjectProvider } from "@/lib/project-scope";
import type { PublicProject } from "@/lib/projects";
import { resolveTenantScope, type TenantScope } from "@/lib/tenant-scope";
import { TenantScopeContext, useDashboardState } from "@/lib/use-dashboard-state";
import { useEndpoint } from "@/lib/use-endpoint";
import { rangeLabel } from "@/lib/range-label";
import { useSidebarCollapsed } from "@/lib/use-sidebar-collapsed";

import { AccountMenu } from "./AccountMenu";
import { CompareControl } from "./CompareControl";
import { DateRangePicker } from "./DateRangePicker";
import { FilterMenu } from "./FilterMenu";
import { ProjectPicker } from "./ProjectPicker";
import { fmt, type Row } from "./ui";

type ShellProps = {
  readonly email: string;
  readonly projects: readonly PublicProject[];
  readonly projectsError?: string;
  readonly children: ReactNode;
};

const unknownProject = (id: string | undefined): string =>
  id !== undefined && isPastedId(id)
    ? "This project was pasted in for an earlier sign-in, or by someone else. Add it again to see it."
    : `This dashboard has no project called ${id}.`;

export const Shell = ({ email, projects, projectsError, children }: ShellProps) => {
  const { state, update } = useDashboardState();
  const project = state.project === undefined ? projects[0] : projects.find(({ id }) => id === state.project);
  const unknown = project === undefined ? unknownProject(state.project) : undefined;
  const named = projects.length > 1 || project?.pasted === true;
  const { goals, goalErrors } = project ?? { goals: [], goalErrors: [] };
  return (
    <ProjectProvider value={{ id: named ? project?.id : undefined, goals, goalErrors }}>
      <TenantShell
        email={email}
        problem={projectsError ?? unknown}
        picker={
          named || (unknown !== undefined && projects.length > 0) ? (
            <ProjectPicker projects={projects} chosen={project?.id} onChoose={(id) => update(inProject(state, id))} />
          ) : undefined
        }
      >
        {children}
      </TenantShell>
    </ProjectProvider>
  );
};

const TenantShell = ({
  email,
  problem,
  picker,
  children,
}: {
  email: string;
  problem: string | undefined;
  picker: ReactNode;
  children: ReactNode;
}) => {
  const { state } = useDashboardState();
  const tenants = useEndpoint<Row>("tenants", {}, problem === undefined);
  const scope: TenantScope =
    problem === undefined ? resolveTenantScope({ chosen: state.tenant, tenants }) : { kind: "unavailable", message: problem };
  return (
    <TenantScopeContext.Provider value={scope.kind === "ready" ? scope.tenant : undefined}>
      <ShellFrame email={email} scope={scope} picker={picker}>
        {children}
      </ShellFrame>
    </TenantScopeContext.Provider>
  );
};

const ShellFrame = ({
  email,
  scope,
  picker,
  children,
}: {
  email: string;
  scope: TenantScope;
  picker: ReactNode;
  children: ReactNode;
}) => {
  const { state, update, zone, params } = useDashboardState();
  const tenant = scope.kind === "ready" ? scope.tenant : undefined;
  const settled = scope.kind === "ready" || scope.kind === "pinned";
  const sidebar = useSidebarCollapsed();
  const pathname = usePathname();
  const onSpeed = pathname === "/speed";
  const onOverview = pathname === "/";
  const onSettings = pathname === "/settings";
  const onFunnels = pathname === "/funnels";
  const onPaths = pathname === "/conversion-paths";
  const onPages = pathname === "/reports/pages" || pathname === "/reports/paths";
  const comparable = onOverview || onSpeed || onFunnels || onPaths || pathname.startsWith("/reports/");
  const domains = useEndpoint<Row>("domains", { tenant_id: tenant }, settled);

  const showTenants = scope.kind === "ready" && scope.tenants.length > 0;
  const filters = activeFilters(state.filters);
  const custom = "from" in state.range ? state.range : undefined;
  const shownPage = pathname === "/reports/paths" ? state.page : undefined;
  const online = useEndpoint<Row>(
    "current_visitors",
    { tenant_id: tenant, domain: state.domain, include_bots: params.include_bots, ...state.filters, page: shownPage },
    settled,
  );
  const away = withoutPage(state);
  const nav: SidebarNavProps["items"] = [
    { href: hrefFor("/", away), label: "Overview", icon: "chart", active: onOverview || (pathname.startsWith("/reports/") && !onPages) },
    { href: hrefFor("/reports/pages", away), label: "Pages", icon: "pages", active: onPages },
    { href: hrefFor("/funnels", away), label: "Funnels", icon: "funnel", active: onFunnels },
    { href: hrefFor("/conversion-paths", away), label: "Conversion paths", icon: "paths", active: onPaths },
    { href: hrefFor("/speed", away), label: "Speed Insights", icon: "gauge", active: onSpeed },
  ];
  return (
    <div className="layout">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      <SidebarNav
        items={nav}
        collapsed={sidebar.collapsed}
        onToggle={sidebar.toggle}
        brand="Analytics"
        site={
          <>
          {picker}
          {showTenants && (
            <select
              aria-label="Tenant"
              value={tenant}
              onChange={(e) => update({ ...state, tenant: e.target.value, domain: undefined })}
            >
              {(scope.kind === "ready" && scope.tenants.includes(scope.tenant) ? scope.tenants : [tenant ?? ""]).map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Domain"
            value={state.domain ?? ""}
            onChange={(e) => update({ ...state, domain: e.target.value || undefined })}
          >
            <option value="">All domains</option>
            {(domains.data ?? []).map((row) => (
              <option key={String(row.domain)} value={String(row.domain)}>{String(row.domain)}</option>
            ))}
          </select>
          </>
        }
        account={<AccountMenu email={email} collapsed={sidebar.collapsed} settingsHref={hrefFor("/settings", away)} />}
      />
      <div className="app">
        <PageHeader
          title={shownPage ?? nav.find(({ active }) => active)?.label ?? "Settings"}
          subtitle={
            onSettings
              ? "Preferences for this browser"
              : `${rangeLabel(state.range)} · ${zone}${online.unsupported === undefined ? ` · ${fmt(online.data?.[0]?.sessions ?? 0)} online now` : ""}`
          }
        >
          {!onSettings && (
          <>
          <div className="controls-row" data-controls-row>
            <DateRangePicker
              range={state.range}
              zone={zone}
              onChange={(range) => update({ ...state, range })}
              onZoneChange={(tz) => update({ ...state, tz })}
            />
            <FilterMenu
              filters={state.filters}
              params={params}
              onChange={(next) => update({ ...state, filters: next })}
              includeBots={state.includeBots === true}
              onIncludeBotsChange={(include) => update({ ...state, includeBots: include || undefined })}
            />
          </div>
          {comparable && (
            <div className="controls-row" data-controls-row>
              <CompareControl state={state} onChange={update} />
            </div>
          )}
          </>
          )}
        </PageHeader>
        {!onSettings && (filters.length > 0 || custom || onOverview) && (
          <div className="chips">
            {custom && (
              <button onClick={() => update({ ...state, range: { days: DEFAULT_DAYS } })}>
                {custom.from === custom.to ? custom.from : `${custom.from} → ${custom.to}`} ×
              </button>
            )}
            {filters.map(({ key, value }) => (
              <button
                key={key}
                onClick={() => update({ ...state, filters: toggleFilter(state.filters, key, value) })}
              >
                {FILTER_TITLE[key]}: {value} ×
              </button>
            ))}
            {filters.length === 0 && onOverview && (
              <span className="muted">Showing all traffic.</span>
            )}
            {filters.length > 0 && <button onClick={() => update({ ...state, filters: {} })}>Clear filters</button>}
          </div>
        )}
        <main id="main" tabIndex={-1}>
          {scope.kind === "loading" && <p role="status">Loading tenants…</p>}
          {scope.kind === "unavailable" && <p role="alert">{scope.message}</p>}
          {settled && children}
        </main>
      </div>
    </div>
  );
};
