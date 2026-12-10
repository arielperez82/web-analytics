import { describe, expect, it } from "vitest";

import { bandTone, bandWord, readScore, scoreNote, SPEED_SCORE_EXPLANATION } from "./speed-score";

const row = {
  form_factor: "all",
  score: 72,
  band: "needs_improvement",
  previous_score: 68,
  score_change: 4,
  weight_covered: 100,
  missing_metrics: [],
  measurements: 120,
};

describe("readScore", () => {
  it("takes the row of all visitors", () => {
    const mobile = { ...row, form_factor: "mobile", score: 10 };

    expect(readScore([mobile, row])?.score).toBe(72);
  });

  it("reads nothing from rows that are not the score's", () => {
    expect(readScore([{ unrelated: 1 }])).toBeUndefined();
    expect(readScore(undefined)).toBeUndefined();
    expect(readScore([{ ...row, score: "72" }])).toBeUndefined();
    expect(readScore([{ ...row, missing_metrics: "INP" }])).toBeUndefined();
  });

  it("keeps an empty score and an empty change as they are", () => {
    expect(readScore([{ ...row, score: null, band: null, score_change: null }])).toEqual(
      expect.objectContaining({ score: null, band: null, score_change: null }),
    );
  });
});

describe("bandTone and bandWord", () => {
  it.each([
    ["good", "good", "good"],
    ["needs_improvement", "warn", "needs improvement"],
    ["poor", "bad", "poor"],
  ])("reads %s as the tone %s, in words %s", (band, tone, word) => {
    expect(bandTone(band)).toBe(tone);
    expect(bandWord(band)).toBe(word);
  });

  it("gives no tone and no word to no band", () => {
    expect(bandTone(null)).toBeUndefined();
    expect(bandWord(null)).toBeUndefined();
  });
});

describe("scoreNote", () => {
  it("says nothing when every metric was measured", () => {
    expect(scoreNote(row)).toBeUndefined();
  });

  it("names what was not measured when the score rests on the rest", () => {
    expect(scoreNote({ ...row, missing_metrics: ["INP", "TTFB"], weight_covered: 60 })).toBe(
      "Scored on the metrics that were measured. Not measured: INP and TTFB.",
    );
  });

  it("says why there is no score, and what is missing", () => {
    expect(scoreNote({ ...row, score: null, band: null, missing_metrics: ["INP", "FCP", "TTFB"], weight_covered: 50 })).toBe(
      "Too few metrics were measured to score. Not measured: INP, FCP and TTFB.",
    );
  });

  it("says why there is no score when nothing was measured", () => {
    expect(
      scoreNote({ ...row, score: null, band: null, missing_metrics: ["INP", "LCP", "CLS", "FCP", "TTFB"], weight_covered: 0, measurements: 0 }),
    ).toBe("No web vitals were measured in this range.");
  });
});

describe("SPEED_SCORE_EXPLANATION", () => {
  it("says what the score is made of and how its bands read", () => {
    expect(SPEED_SCORE_EXPLANATION).toBe(
      "Scored 0 to 100 from real visitors' LCP, INP, CLS, FCP and TTFB at the 75th percentile, on Lighthouse's scoring curves. 90 and up is good, 50 to 89 needs improvement, below 50 poor.",
    );
  });
});
