import { createFilterLookup } from "./report-filters";

/** One lookup for the whole server, so every request shares what a workspace last said. */
export const workspaceFilters = createFilterLookup({ fetch: (url, init) => fetch(url, init), now: Date.now });
