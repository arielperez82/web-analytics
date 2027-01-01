"use client";

import Link from "next/link";
import { useState } from "react";

import {
  CAMPAIGN_DIMENSIONS,
  type CampaignDimension,
  DEFAULT_CAMPAIGN_DIMENSIONS,
} from "@/lib/campaign-dimensions";
import { comparisonTitle, comparisonWords } from "@/lib/comparison-words";
import { type DashboardState, hrefFor } from "@/lib/dashboard-state";
import type { ComparisonParams, QueryParams } from "@/lib/use-dashboard-state";
import { useDebounced } from "@/lib/use-debounced";
import { useEndpoint } from "@/lib/use-endpoint";

import { changeOf, RowLabel } from "./ranked-cells";
import { fmt, Panel, type Row, Status } from "./ui";

const SEARCH_DELAY_MS = 250;

const titleOf = (name: CampaignDimension): string =>
  `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

const toggled = (
  chosen: readonly CampaignDimension[],
  name: CampaignDimension,
): readonly CampaignDimension[] =>
  CAMPAIGN_DIMENSIONS.filter((candidate) =>
    candidate === name ? !chosen.includes(name) : chosen.includes(candidate),
  );

export const CampaignsTable = ({
  state,
  params,
  comparison,
  onChange,
  limit = 10,
  detail = false,
  seeAll = true,
  onMore,
}: {
  state: DashboardState;
  params: QueryParams;
  comparison?: ComparisonParams;
  onChange: (next: DashboardState) => void;
  limit?: number;
  detail?: boolean;
  seeAll?: boolean;
  onMore?: () => void;
}) => {
  const [search, setSearch] = useState("");
  const wanted = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const chosen = state.campaignBy ?? DEFAULT_CAMPAIGN_DIMENSIONS;
  const comparing = comparison !== undefined;
  const { data, loading, error, unsupported, refreshing, retry } = useEndpoint<Row>(
    "campaigns",
    {
      ...params,
      ...comparison,
      dimensions: chosen.join(","),
      search: wanted === "" ? undefined : wanted,
      limit: String(limit),
      include_previous_period: comparing ? "true" : undefined,
    },
  );
  const rows = data ?? [];
  const choose = (name: CampaignDimension) => {
    const next = toggled(chosen, name);
    if (next.length > 0) onChange({ ...state, campaignBy: next });
  };
  return (
    <Panel title="Campaigns">
      <div className="chips" role="group" aria-label="Break down by">
        {CAMPAIGN_DIMENSIONS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={chosen.includes(name)}
            aria-disabled={
              chosen.length === 1 && chosen.includes(name) ? true : undefined
            }
            onClick={() => choose(name)}
          >
            {titleOf(name)}
          </button>
        ))}
      </div>
      {detail && (
        <input
          type="search"
          aria-label="Search campaigns"
          placeholder="Search campaigns"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      <Status
        loading={loading}
        refreshing={refreshing}
        error={error}
        unsupported={unsupported}
        stale={data !== undefined}
        empty={data?.length === 0}
        onRetry={retry}
      />
      <div className="table-scroll">
        <table className="campaigns">
          <thead>
            <tr>
              {chosen.map((name) => (
                <th key={name}>{titleOf(name)}</th>
              ))}
              <th className="num">Sessions</th>
              <th className="num">Hits</th>
              {comparison !== undefined && (
                <th className="num">
                  vs {comparisonWords(comparison.compare)}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={String(row.utm ?? "")}>
                {chosen.map((name, index) => (
                  <td key={name} className={index === 0 ? "label dim" : "dim"}>
                    {index === 0 && (
                      <span
                        className="bar"
                        style={{ width: `${Number(row.bar_percent ?? 0)}%` }}
                      />
                    )}
                    {index === 0 && comparing && (
                      <span
                        className="bar ghost"
                        aria-hidden="true"
                        style={{
                          width: `${Number(row.previous_bar_percent ?? 0)}%`,
                        }}
                      />
                    )}
                    <RowLabel value={String(row[name] ?? "")} />
                    {index === 0 && comparison !== undefined && (
                      <span className="ds-sr">
                        {comparisonTitle(comparison.compare)}:{" "}
                        {fmt(row.previous_sessions)} sessions
                      </span>
                    )}
                  </td>
                ))}
                <td className="num">{fmt(row.sessions)}</td>
                <td className="num muted">{fmt(row.hits)}</td>
                {comparison !== undefined && (
                  <td className="num change">
                    {changeOf(row, comparison.compare)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {onMore && rows.length >= limit && (
        <button onClick={onMore}>Show more</button>
      )}
      {!detail && seeAll && (
        <Link className="see-all" href={hrefFor("/reports/campaigns", state)}>
          See all
        </Link>
      )}
    </Panel>
  );
};
