import { p } from "@tinybirdco/sdk";

import { tenantScopeSql } from "./tenant";
import { textParamSql } from "./text-param";

const PAGE_DESCRIPTION =
  "A page in context, e.g. /pricing, spelled exactly as top_pages lists it (a percent-encoded path stays encoded, not decoded); a trailing slash is ignored. Counts keep that page's views and the sessions and visitors that viewed it; breakdowns keep the sessions that viewed it";

export const PAGE_PARAM_SQL = textParamSql({ name: "page", description: PAGE_DESCRIPTION });

/** A path as the page reports list it: one trailing slash dropped, the root kept. */
export const pagePathSql = (path: string): string =>
  `if(endsWith(${path}, '/') AND ${path} != '/', substring(${path}, 1, length(${path}) - 1), ${path})`;

/** A hit is a view of the page in context. */
export const pageInContextSql = `${pagePathSql("pathname")} = ${pagePathSql(PAGE_PARAM_SQL)}`;

/** True in a template when the request narrows to a page: the page's own figures (views, bounce and exit) apply. */
export const hasPageSql = "defined(page)";

/**
 * True in a template when the request narrows to some sessions, so a node must read session ids. Only a page does
 * today; a session filter on sources, channels or campaigns would join it here.
 */
export const hasSessionFilterSql = `(${hasPageSql})`;

/** Keeps only the views of the page in context, for counts of views, sessions and visitors. */
export const pageViewsFilterSql = `
            {% if ${hasPageSql} %}
            AND ${pageInContextSql}
            {% end %}`;

/**
 * Keeps the hits of the sessions the request narrows to: with a page, those that viewed it inside the
 * window the caller scans. A session filter on sources, channels or campaigns would join it here.
 */
export const sessionFilterSql = (window: string): string => `
            {% if ${hasSessionFilterSql} %}
            AND (tenant_id, session_id) IN (
                SELECT tenant_id, session_id
                FROM analytics_hits
                WHERE ${window}${tenantScopeSql}
                    {% if defined(domain) %}
                    AND domain = {{ String(domain, description="Filter by domain") }}
                    {% end %}
                    AND ${pageInContextSql}
            )
            {% end %}`;

export const sessionFilterParams = {
  page: p.string().optional().describe(PAGE_DESCRIPTION),
};
