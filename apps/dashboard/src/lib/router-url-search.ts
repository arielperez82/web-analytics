import { locationPathname, locationSearch } from "./browser-location";
import { hrefWithSearch } from "./dashboard-state";
import type { UrlSearch } from "./url-search";

export type ReplacingRouter = {
  readonly replace: (href: string, options?: { readonly scroll?: boolean }) => void;
};

type Asked = { readonly search: string; readonly leaving: string };

const locationHref = (): string => hrefWithSearch(locationPathname(), locationSearch());

export const routerUrlSearch = (router: ReplacingRouter): UrlSearch => {
  const held: { asked: Asked | undefined } = { asked: undefined };
  const pending = (): Asked | undefined => {
    if (held.asked?.leaving !== locationHref()) held.asked = undefined;
    return held.asked;
  };
  return {
    read: () => pending()?.search ?? locationSearch(),
    replace: (search) => {
      held.asked = { search, leaving: pending()?.leaving ?? locationHref() };
      router.replace(hrefWithSearch(locationPathname(), search), { scroll: false });
    },
  };
};
