const CLIENT_IP_HEADERS = ["x-forwarded-for", "cf-connecting-ip"] as const;

export type ClientIpHeader = (typeof CLIENT_IP_HEADERS)[number];

export const parseClientIpHeader = (
  raw: string | undefined,
): ClientIpHeader | undefined => {
  const named = raw?.trim().toLowerCase() || "x-forwarded-for";
  return CLIENT_IP_HEADERS.find((header) => header === named);
};
