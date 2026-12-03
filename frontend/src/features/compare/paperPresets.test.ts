import { describe, expect, it } from "vitest";
import { planRuns } from "./kdPlan";
import { offered, PAPER_KD_QUICK, PAPER_SWEEP_QUICK } from "./paperPresets";

describe("paper presets", () => {
  it("keeps only what the server offers, in the preset's order", () => {
    expect(offered(["baseline", "tower32", "tombstone32"], ["tower32", "baseline"])).toEqual(["baseline", "tower32"]);
  });

  it("makes a quick kd run: tower32 against nanoflann and PCL at its automatic depth, two distributions, both query places", () => {
    const runs = planRuns(PAPER_KD_QUICK);
    expect(runs).toHaveLength(4);
    expect(runs.every((r) => r.n === 100000 && r.leaf === 20 && r.depth === 0)).toBe(true);
  });

  it("stays within the server's limit of 200 runs per sweep", () => {
    const p = PAPER_SWEEP_QUICK;
    expect(p.sizes.length * p.variants.length * p.ops.length * p.dists.length).toBeLessThanOrEqual(200);
    expect(p.ops).toContain("locate"); // the updates measurement needs it
  });
});
