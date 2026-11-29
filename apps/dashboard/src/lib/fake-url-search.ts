import type { UrlSearch } from "./url-search";

export const fakeUrlSearch = (initial: string): UrlSearch => {
  const held = { search: initial };
  return {
    read: () => held.search,
    replace: (search) => {
      held.search = search;
    },
  };
};
