import { p } from "@tinybirdco/sdk";

const PAGE_DESCRIPTION =
  "A page in context, e.g. /pricing; a trailing slash is ignored. Counts keep that page's views and the sessions and visitors that viewed it; breakdowns keep the sessions that viewed it";

const PAGE = `{{ String(page, description="${PAGE_DESCRIPTION}") }}`;

/** A path as the page reports list it: one trailing slash dropped, the root kept. */
export const pagePathSql = (path: string): string =>
  `if(endsWith(${path}, '/') AND ${path} != '/', substring(${path}, 1, length(${path}) - 1), ${path})`;

/** A hit is a view of the page in context. */
export const pageInContextSql = `${pagePathSql("pathname")} = ${pagePathSql(PAGE)}`;

/** True in a template when the request narrows to a page. */
export const hasPageSql = "defined(page)";

/** Keeps only the views of the page in context, for counts of views, sessions and visitors. */
export const pageViewsFilterSql = `
            {% if ${hasPageSql} %}
            AND ${pageInContextSql}
            {% end %}`;

export const sessionFilterParams = {
  page: p.string().optional().describe(PAGE_DESCRIPTION),
};
