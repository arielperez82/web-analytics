export type FilterKey = "page" | "location" | "device" | "browser";
export type Filters = Readonly<Partial<Record<FilterKey, string>>>;

export const FILTER_KEYS: readonly FilterKey[] = ["page", "location", "device", "browser"];

export const FILTER_LABEL_KEYS: Readonly<Record<FilterKey, string>> = {
  page: "pathname",
  location: "location",
  device: "device",
  browser: "browser",
};

export const FILTER_TITLE: Readonly<Record<FilterKey, string>> = {
  page: "Page",
  location: "Country",
  device: "Device",
  browser: "Browser",
};

export const toggleFilter = (
  filters: Filters,
  key: FilterKey,
  value: string,
): Filters => {
  const { [key]: current, ...others } = filters;
  return current === value ? others : { ...others, [key]: value };
};

export const activeFilters = (
  filters: Filters,
): readonly { readonly key: FilterKey; readonly value: string }[] =>
  FILTER_KEYS.flatMap((key) => {
    const value = filters[key];
    return value ? [{ key, value }] : [];
  });
