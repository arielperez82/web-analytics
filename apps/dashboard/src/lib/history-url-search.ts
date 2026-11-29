import { locationPathname, locationSearch } from "./browser-location";
import { hrefWithSearch } from "./dashboard-state";
import type { UrlSearch } from "./url-search";

export const historyUrlSearch: UrlSearch = {
  read: locationSearch,
  replace: (search) => window.history.replaceState(null, "", hrefWithSearch(locationPathname(), search)),
};
