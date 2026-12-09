import { p } from "@tinybirdco/sdk";

import {
  channelSql,
  firstTouchSql,
  firstTouchUtmColumnsSql,
  sessionUtmColumnsSql,
  sessionVisitsSql,
  sourceKeptSql,
  sourceSql,
  visitorCampaignsSql,
  visitorUtmColumnsSql,
} from "./acquisition";
import { tenantScopeSql, domainParamSql } from "./tenant";
import { textParamSql } from "./text-param";

const PAGE_DESCRIPTION =
  "A page in context, e.g. /pricing, spelled exactly as top_pages lists it (a percent-encoded path stays encoded, not decoded); a trailing slash is ignored. Counts keep that page's views and the sessions and visitors that viewed it; breakdowns keep the sessions that viewed it";

const SOURCE_DESCRIPTION =
  "A traffic source, e.g. google.com, spelled as top_sources lists it: keeps the sessions with a page view referred from that domain in the period, as top_sources counts them, every figure covering those sessions whole";

const CHANNEL_DESCRIPTION =
  "An acquisition channel as channels lists it: Paid, Email, Organic Search, Social, Referral or Direct. Keeps the sessions whose first page view in the period came that way, an anonymous visitor's later session keeping the campaign it arrived with, as channels attributes them, every figure covering those sessions whole";

const CAMPAIGN_DESCRIPTION =
  "A campaign (utm_campaign) as campaigns lists it by dimensions=campaign, case ignored. Keeps the sessions whose first page view in the period carried it, an anonymous visitor's later session keeping the campaign it arrived with, as campaigns attributes them, every figure covering those sessions whole. (none) is the report's label for sessions without a campaign, not a campaign, and matches none";

export const ACQUISITION_NOTE =
  "With source, channel or campaign (combined with each other and with every other filter by AND), only the sessions that arrived that way, as top_sources, channels and campaigns count them in the period, each measured whole; sessions that sent events but no page view have no source, channel or campaign and are left out";

export const VITALS_ACQUISITION_NOTE =
  "With source, channel or campaign, only the vitals of the sessions that arrived that way in the window, as top_sources, channels and campaigns count them";

export const PAGE_PARAM_SQL = textParamSql({ name: "page", description: PAGE_DESCRIPTION });

const SOURCE_PARAM_SQL = textParamSql({ name: "source", description: SOURCE_DESCRIPTION });

const CHANNEL_PARAM_SQL = textParamSql({ name: "channel", description: CHANNEL_DESCRIPTION });

const CAMPAIGN_PARAM_SQL = textParamSql({ name: "campaign", description: CAMPAIGN_DESCRIPTION });

const CAMPAIGN_UTMS = ["utm_campaign"] as const;

/** A path as the page reports list it: one trailing slash dropped, the root kept. */
export const pagePathSql = (path: string): string =>
  `if(endsWith(${path}, '/') AND ${path} != '/', substring(${path}, 1, length(${path}) - 1), ${path})`;

/** A hit is a view of the page in context. */
export const pageInContextSql = `${pagePathSql("pathname")} = ${pagePathSql(PAGE_PARAM_SQL)}`;

/** True in a template when the request narrows to a page: the page's own figures (views, bounce and exit) apply. */
export const hasPageSql = "defined(page)";

const hasFirstTouchFilterSql = "defined(channel) or defined(campaign)";

export const hasAcquisitionFilterSql = `(defined(source) or ${hasFirstTouchFilterSql})`;

/** True in a template when the request narrows to some sessions, so a node must read session ids. */
export const hasSessionFilterSql = `(${hasPageSql} or ${hasAcquisitionFilterSql})`;

/** Keeps only the views of the page in context, for counts of views, sessions and visitors. */
export const pageViewsFilterSql = `
            {% if ${hasPageSql} %}
            AND ${pageInContextSql}
            {% end %}`;

const domainFilterSql = `
                    {% if defined(domain) %}
                    AND domain = ${domainParamSql()}
                    {% end %}`;

const anyWindowSql = (windows: readonly string[]): string => windows.map((window) => `(${window})`).join(" OR ");

const firstTouchSessionsSql = (window: string): string => `
                SELECT tenant_id, session_id
                FROM (${firstTouchSql({
                  sessions: `(${sessionVisitsSql({ window, honoursDeviceFilter: true, extraColumns: sessionUtmColumnsSql(CAMPAIGN_UTMS) })})`,
                  visitorCampaigns: `(${visitorCampaignsSql({ window, extraColumns: visitorUtmColumnsSql(CAMPAIGN_UTMS) })})`,
                  extraColumns: `,
            v.tenant_id as tenant_id${firstTouchUtmColumnsSql(CAMPAIGN_UTMS)}`,
                })})
                WHERE 1
                    {% if defined(channel) %}
                    AND ${channelSql} = ${CHANNEL_PARAM_SQL}
                    {% end %}
                    {% if defined(campaign) %}
                    AND utm_campaign != ''
                    AND utm_campaign = lower(${CAMPAIGN_PARAM_SQL})
                    {% end %}`;

export const acquisitionFilterSql = (windows: readonly string[]): string => `
            {% if defined(source) %}
            AND (tenant_id, session_id) IN (
                SELECT tenant_id, session_id
                FROM analytics_hits
                WHERE (${anyWindowSql(windows)})${tenantScopeSql}${domainFilterSql}
                    AND ${sourceKeptSql}
                    AND ${sourceSql} = ${SOURCE_PARAM_SQL}
            )
            {% end %}
            {% if ${hasFirstTouchFilterSql} %}
            AND (${windows.map((window) => `(tenant_id, session_id) IN (${firstTouchSessionsSql(window)}
            )`).join(" OR ")})
            {% end %}`;

export const acquiredInSql = (window: string): string => `(1${acquisitionFilterSql([window])}
            )`;

/**
 * Keeps the hits of the sessions the request narrows to: with a page, those that viewed it inside the window the
 * caller scans; with a source, channel or campaign, those that arrived that way in the acquisition windows.
 */
export const sessionFilterSql = (window: string, acquisitionWindows: readonly string[] = [window]): string => `
            {% if ${hasPageSql} %}
            AND (tenant_id, session_id) IN (
                SELECT tenant_id, session_id
                FROM analytics_hits
                WHERE ${window}${tenantScopeSql}${domainFilterSql}
                    AND ${pageInContextSql}
            )
            {% end %}${acquisitionFilterSql(acquisitionWindows)}`;

export const acquisitionFilterParams = {
  source: p.string().optional().describe(SOURCE_DESCRIPTION),
  channel: p.string().optional().describe(CHANNEL_DESCRIPTION),
  campaign: p.string().optional().describe(CAMPAIGN_DESCRIPTION),
};

export const sessionFilterParams = {
  page: p.string().optional().describe(PAGE_DESCRIPTION),
  ...acquisitionFilterParams,
};
