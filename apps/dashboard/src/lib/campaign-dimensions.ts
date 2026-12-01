export const CAMPAIGN_DIMENSIONS = ["source", "medium", "campaign", "term", "content"] as const;

export type CampaignDimension = (typeof CAMPAIGN_DIMENSIONS)[number];

export const DEFAULT_CAMPAIGN_DIMENSIONS: readonly CampaignDimension[] = ["source", "medium"];

export const parseCampaignDimensions = (value: string | null): readonly CampaignDimension[] | undefined => {
  const named = (value ?? "").split(",");
  const chosen = CAMPAIGN_DIMENSIONS.filter((name) => named.includes(name));
  return chosen.length === 0 ? undefined : chosen;
};

export const sameDimensions = (a: readonly CampaignDimension[], b: readonly CampaignDimension[]): boolean =>
  a.length === b.length && a.every((name, index) => name === b[index]);
