import { describe, expect, it } from "vitest";
import { buildQuery } from "./api";
import { countdownParts, formatBytes, formatHours } from "./format";

describe("countdownParts", () => {
  it("splits a duration into d/h/m/s", () => {
    const now = 1_000_000;
    const target = now + ((2 * 24 + 3) * 3600 + 4 * 60 + 5) * 1000;
    expect(countdownParts(target, now)).toEqual({ days: 2, hours: 3, minutes: 4, seconds: 5, done: false });
  });
  it("is done at or after the target", () => {
    expect(countdownParts(1000, 1000).done).toBe(true);
    expect(countdownParts(1000, 5000)).toMatchObject({ days: 0, seconds: 0, done: true });
  });
});

describe("format helpers", () => {
  it("formats bytes and hours", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(50_500_000)).toBe("48.2 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3.0 GB");
    expect(formatHours(45)).toBe("45 min");
    expect(formatHours(110)).toBe("1.8 hrs");
  });
});

describe("buildQuery", () => {
  it("skips empty values and joins arrays", () => {
    expect(buildQuery({ q: "star", tags: ["racing", "3d"], platform: undefined, minRating: 0, empty: "", list: [] })).toBe(
      "?q=star&tags=racing%2C3d&minRating=0",
    );
    expect(buildQuery(undefined)).toBe("");
  });
});
