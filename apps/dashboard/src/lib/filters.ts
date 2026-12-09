export type FilterKey = "source" | "channel" | "campaign" | "location" | "device" | "browser";
export type Filters = Readonly<Partial<Record<FilterKey, string>>>;

export const FILTER_KEYS: readonly FilterKey[] = ["source", "channel", "campaign", "location", "device", "browser"];

export type FilterChoice = {
  readonly key: FilterKey;
  readonly endpoint: string;
  readonly labelKey: string;
  readonly params?: Readonly<Record<string, string>>;
};

export const FILTER_CHOICES: readonly FilterChoice[] = [
  { key: "source", endpoint: "top_sources", labelKey: "referrer" },
  { key: "channel", endpoint: "channels", labelKey: "channel" },
  { key: "campaign", endpoint: "campaigns", labelKey: "campaign", params: { dimensions: "campaign" } },
  { key: "location", endpoint: "top_locations", labelKey: "location" },
  { key: "device", endpoint: "top_devices", labelKey: "device" },
  { key: "browser", endpoint: "top_browsers", labelKey: "browser" },
];

export const UNNAMED_VALUES: readonly string[] = ["", "(none)"];

export const FILTER_TITLE: Readonly<Record<FilterKey, string>> = {
  source: "Source",
  channel: "Channel",
  campaign: "Campaign",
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
