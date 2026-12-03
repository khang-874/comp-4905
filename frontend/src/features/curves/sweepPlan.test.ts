import { describe, expect, it } from "vitest";
import { defaultSweepName, estimateSweepSeconds, fmtDuration, runsPerSeed, type SweepPlan } from "./sweepPlan";

const base: SweepPlan = {
  dim: 2,
  sizes: [10000, 100000],
  dists: ["uniform", "clustered"],
  allocs: ["arena"],
  variants: ["baseline", "tower32"],
  ops: ["locate", "nn"],
  seeds: 1,
};

describe("sweep plan", () => {
  it("counts the product of the choices", () => {
    expect(runsPerSeed(base)).toBe(16);
  });

  it("estimates more time for more seeds, larger sizes and the update measurement of locate", () => {
    const t = estimateSweepSeconds(base);
    expect(estimateSweepSeconds({ ...base, seeds: 2 })).toBeCloseTo(2 * t);
    expect(estimateSweepSeconds({ ...base, sizes: [1000000] })).toBeGreaterThan(t);
    expect(estimateSweepSeconds({ ...base, ops: ["nn", "range"] })).toBeLessThan(t);
    expect(estimateSweepSeconds({ ...base, dim: 3 })).toBeLessThan(t);
  });

  it("puts the paper's quick sweep at a few minutes", () => {
    const paper: SweepPlan = {
      ...base,
      sizes: [10000, 30000, 100000],
      variants: ["baseline", "compact", "compact32", "tower32", "tombstone32"],
      ops: ["locate", "insert", "erase", "range", "nn"],
    };
    const t = estimateSweepSeconds(paper);
    expect(t).toBeGreaterThan(120);
    expect(t).toBeLessThan(900);
  });

  it("formats a duration and a default name", () => {
    expect(fmtDuration(12)).toBe("about 12 s");
    expect(fmtDuration(300)).toBe("about 5 min");
    expect(fmtDuration(5400)).toBe("about 1.5 h");
    expect(defaultSweepName(new Date(2026, 11, 3, 14, 2, 9))).toBe("sweep 14:02:09");
  });
});
