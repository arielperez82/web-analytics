import { describe, expect, it } from "vitest";

import { isValidInstant } from "./compare-window";

describe("isValidInstant", () => {
  it.each(["2026-11-10T05:00:00Z", "2026-11-10T05:00:00+05:30", "2024-02-29T23:59:59Z"])("accepts %s", (value) => {
    expect(isValidInstant(value)).toBe(true);
  });

  it.each(["2023-02-31T00:00:00Z", "2026-11-10T24:00:00Z", "2026-11-10", "yesterday", "", "2026-11-10T05:00:00"])(
    "refuses %s",
    (value) => {
      expect(isValidInstant(value)).toBe(false);
    },
  );
});
