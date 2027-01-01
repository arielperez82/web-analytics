export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const parseJson = (raw: string): unknown => {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
};

/** Undefined unless it was sent as JSON, which a page elsewhere cannot do unasked: a plain form can only send text. */
export const jsonBodyOf = async (request: Request): Promise<unknown> => {
  const [type] = (request.headers.get("Content-Type") ?? "").split(";");
  return type.trim().toLowerCase() === "application/json" ? parseJson(await request.text()) : undefined;
};
