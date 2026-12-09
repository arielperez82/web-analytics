export type FilterKey = "location" | "device" | "browser";
export type Filters = Readonly<Partial<Record<FilterKey, string>>>;

export const FILTER_KEYS: readonly FilterKey[] = ["location", "device", "browser"];

export type FilterChoice = {
  readonly key: FilterKey;
  readonly endpoint: string;
  readonly labelKey: string;
};

export const FILTER_CHOICES: readonly FilterChoice[] = [
  { key: "location", endpoint: "top_locations", labelKey: "location" },
  { key: "device", endpoint: "top_devices", labelKey: "device" },
  { key: "browser", endpoint: "top_browsers", labelKey: "browser" },
];

export const FILTER_TITLE: Readonly<Record<FilterKey, string>> = {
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
