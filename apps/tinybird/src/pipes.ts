/**
 * Tinybird Internal Pipe Definitions
 */

import {
  defineEndpoint,
  definePipe,
  node,
  t,
  p,
  type InferParams,
  type InferOutputRow,
} from "@tinybirdco/sdk";

import { tenantParam, tenantScopeSql } from "./tenant";
import { dashboardToken } from "./tokens";
import { browserSql, deviceSql } from "./user-agent";

const hitsOutput = {
  timestamp: t.dateTime(),
  action: t.string(),
  version: t.string(),
  session_id: t.string(),
  tenant_id: t.string(),
  domain: t.string(),
  location: t.string(),
  referrer: t.string(),
  pathname: t.string(),
  href: t.string(),
  utm_source: t.string(),
  utm_medium: t.string(),
  utm_campaign: t.string(),
  utm_term: t.string(),
  utm_content: t.string(),
  visitor_id: t.string(),
  id_mode: t.string(),
  visitor_key: t.string(),
  is_bot: t.uint8(),
  current_domain: t.string(),
  device: t.string(),
  browser: t.string(),
};

/**
 * Analytics hits - parsed page_hit events with browser/device detection. An internal pipe the
 * materializations read without a tenant, so its tenant filter stays optional; it has no endpoint of
 * its own. page_hits is the endpoint over it and requires the tenant.
 */
export const analyticsHits = definePipe("analytics_hits", {
  description:
    "Parsed page_hit events with browser and device detection logic. Use like_filter as a search term over the payload column.",
  nodes: [
    node({
      name: "parsed_hits",
      description: "Parse raw page_hit events",
      sql: `
        SELECT
            timestamp,
            action,
            version,
            coalesce(session_id, '0') as session_id,
            tenant_id,
            multiIf(domain != '', domain, current_domain != '', current_domain, domain_from_payload) as domain,
            domain_from_payload,
            locale,
            location,
            referrer,
            pathname,
            href,
            utm_source,
            utm_medium,
            utm_campaign,
            utm_term,
            utm_content,
            visitor_id,
            id_mode,
            if(visitor_id != '', visitor_id, concat('legacy:', session_id)) as visitor_key,
            is_bot,
            if(domainWithoutWWW(href) = '' and href is not null and href != '', URLHierarchy(href)[1], domainWithoutWWW(href)) as current_domain,
            user_agent
        FROM analytics_events
        WHERE action = 'page_hit'
            {% if defined(tenant_id) %}
            AND tenant_id = {{ String(tenant_id, description="Filter by tenant ID") }}
            {% end %}
            {% if defined(domain) %}
            AND domain = {{ String(domain, description="Filter by domain") }}
            {% end %}
            {% if defined(from_date) %}
            AND timestamp >= {{ Date(from_date, description="Starting date for filtering", required=False) }}
            {% end %}
            {% if defined(to_date) %}
            AND timestamp <= {{ Date(to_date, description="Finishing date for filtering", required=False) }}
            {% end %}
            {% if defined(like_filter) %}
            AND positionCaseInsensitive(payload, {{ String(like_filter, description="Search term; keeps hits whose payload JSON contains it, ignoring case", example="utm_") }}) > 0
            {% end %}
        {% if defined(hits_limit) %}
            LIMIT {{Int32(hits_limit, 20)}}
            OFFSET {{Int32(hits_page, 0) * Int32(hits_limit, 20)}}
        {% end %}
      `,
    }),
    node({
      name: "endpoint",
      sql: `
        SELECT
            timestamp,
            action,
            version,
            session_id,
            tenant_id,
            domain,
            location,
            referrer,
            pathname,
            href,
            utm_source,
            utm_medium,
            utm_campaign,
            utm_term,
            utm_content,
            visitor_id,
            id_mode,
            visitor_key,
            is_bot,
            current_domain,
            ${deviceSql} as device,
            ${browserSql} as browser
        FROM parsed_hits
      `,
    }),
  ],
  params: {
    tenant_id: p.string().optional().describe("Filter by tenant ID"),
    domain: p.string().optional().describe("Filter by domain"),
    from_date: p.date().optional().describe("Starting date for filtering"),
    to_date: p.date().optional().describe("Finishing date for filtering"),
    like_filter: p
      .string()
      .optional()
      .describe("Search term matched anywhere in the payload JSON, ignoring case"),
    hits_limit: p.int32().optional(20).describe("Limit for pagination"),
    hits_page: p.int32().optional(0).describe("Page number for pagination"),
  },
  output: hitsOutput,

});

export type AnalyticsHitsParams = InferParams<typeof analyticsHits>;
export type AnalyticsHitsOutput = InferOutputRow<typeof analyticsHits>;

/**
 * Page hits - the parsed page_hit events of one tenant
 */
export const pageHits = defineEndpoint("page_hits", {
  description:
    "Parsed page_hit events of one tenant with browser and device detection logic. tenant_id is required. Use like_filter as a search term over the payload column.",
  tokens: [{ token: dashboardToken, scope: "READ" }],
  nodes: [
    node({
      name: "endpoint",
      sql: `
        SELECT *
        FROM analytics_hits
        WHERE 1${tenantScopeSql}
      `,
    }),
  ],
  params: {
    tenant_id: tenantParam,
    domain: p.string().optional().describe("Filter by domain"),
    from_date: p.date().optional().describe("Starting date for filtering"),
    to_date: p.date().optional().describe("Finishing date for filtering"),
    like_filter: p
      .string()
      .optional()
      .describe("Search term matched anywhere in the payload JSON, ignoring case"),
    hits_limit: p.int32().optional(20).describe("Limit for pagination"),
    hits_page: p.int32().optional(0).describe("Page number for pagination"),
  },
  output: hitsOutput,
});

export type PageHitsParams = InferParams<typeof pageHits>;
export type PageHitsOutput = InferOutputRow<typeof pageHits>;
