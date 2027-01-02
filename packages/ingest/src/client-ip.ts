const CLIENT_IP_HEADERS = ["x-forwarded-for", "cf-connecting-ip"] as const;

export type ClientIpHeader = (typeof CLIENT_IP_HEADERS)[number];

export const parseClientIpHeader = (
  raw: string | undefined,
): ClientIpHeader | undefined => {
  const named = raw?.trim().toLowerCase() || "x-forwarded-for";
  return CLIENT_IP_HEADERS.find((header) => header === named);
};

const requireAddress = (value: string | null): string => {
  const address = value?.trim();
  if (!address) throw new Error("the trusted address header is missing");
  return address;
};

export const clientIp = (headers: Headers, header: ClientIpHeader): string =>
  header === "cf-connecting-ip"
    ? requireAddress(headers.get(header))
    : ((headers.get(header) ?? "").split(",")[0]?.trim() ?? "");
