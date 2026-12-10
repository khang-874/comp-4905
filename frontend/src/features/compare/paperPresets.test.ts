import { describe, expect, it } from "vitest";
import { planRuns } from "./kdPlan";
import { figureSet, KD_FIGURES, offered, PAPER_SWEEP_QUICK } from "./paperPresets";

const fig = (id: string) => KD_FIGURES.find((f) => f.id === id)!;
const runs = (id: string) => planRuns(fig(id).plan);
const M = 1000000;

describe("paper presets", () => {
  it("keeps only what the server offers, in the preset's order", () => {
    expect(offered(["baseline", "tower32", "tombstone32"], ["tower32", "baseline"])).toEqual(["baseline", "tower32"]);
  });

  it("has the nine figures, with unique ids and queries written group|what", () => {
    expect(KD_FIGURES.map((f) => f.id)).toEqual([
      "kdratio",
      "shortcut",
      "pcl-time",
      "pcl-l1",
      "pcl-llc",
      "updates-pair",
      "updates-split",
      "pcldepth",
      "machines",
    ]);
    expect(new Set(KD_FIGURES.map((f) => f.id)).size).toBe(9);
    expect(new Set(KD_FIGURES.map((f) => f.title)).size).toBe(9);
    for (const f of KD_FIGURES) {
      expect(f.view.queries!.length).toBeGreaterThan(0);
      expect(f.view.queries!.every((q) => /^[a-z ]+\|.+/.test(q))).toBe(true);
      expect(f.view.queryMode).toBe("data");
      expect(f.view.leaf).toBe(20);
    }
    expect(figureSet(fig("kdratio"))).toBe("paper kdratio");
  });

  it("kdratio: two distributions, two seeds, shortcut on, no PCL", () => {
    const r = runs("kdratio");
    expect(r).toHaveLength(4);
    expect(r.every((x) => x.n === M && x.leaf === 20 && x.mode === "data" && x.shortcut && x.depth === 0)).toBe(true);
    expect(r.map((x) => [x.dist, x.seed])).toEqual([
      ["uniform", 1],
      ["uniform", 2],
      ["clustered", 1],
      ["clustered", 2],
    ]);
    expect(fig("kdratio").plan.pcl).toBe(false);
  });

  it("shortcut: two sizes, two distributions, two seeds, shortcut off and on", () => {
    const r = runs("shortcut");
    expect(r).toHaveLength(16);
    expect(r.filter((x) => x.shortcut)).toHaveLength(8);
    expect(new Set(r.map((x) => x.n))).toEqual(new Set([100000, M]));
    expect(fig("shortcut").plan.pcl).toBe(false);
  });

  it("pcl-time, pcl-l1, pcl-llc and updates-pair share one plan of four PCL runs", () => {
    const base = fig("pcl-time").plan;
    for (const id of ["pcl-l1", "pcl-llc", "updates-pair"]) {
      expect(fig(id).plan).toEqual(base);
      expect(fig(id).runLabel).toBe("pcl");
    }
    expect(fig("pcl-time").runLabel).toBe("pcl");
    const r = planRuns(base);
    expect(r).toHaveLength(4);
    expect(base.pcl).toBe(true);
    expect(r.every((x) => x.depth === 0 && x.n === M && x.shortcut)).toBe(true);
    expect(fig("pcl-l1").view.metric).toBe("l1");
    expect(fig("pcl-llc").view.metric).toBe("llc");
  });

  it("updates-split: three seeds on uniform points, the median", () => {
    const r = runs("updates-split");
    expect(r).toHaveLength(6);
    expect(new Set(r.map((x) => x.seed))).toEqual(new Set([1, 2, 3]));
    expect(r.every((x) => x.dist === "uniform")).toBe(true);
    expect(fig("updates-split").view.aggregate).toBe("median");
  });

  it("pcldepth: clustered, seed 1, four depths, drawn by depth", () => {
    const r = runs("pcldepth");
    expect(r).toHaveLength(4);
    expect(r.map((x) => x.depth)).toEqual([8, 10, 12, 14]);
    expect(r.every((x) => x.dist === "clustered" && x.seed === 1)).toBe(true);
    expect(fig("pcldepth").view.layout).toBe("depth");
  });

  it("machines: uniform only, with the ratios table", () => {
    const r = runs("machines");
    expect(r).toHaveLength(2);
    expect(r.every((x) => x.dist === "uniform" && x.n === M)).toBe(true);
    expect(fig("machines").view.ratios).toBe(true);
    expect(fig("machines").view.queries).toContain("ball|ball diameter 0.1");
  });

  it("stays within the server's limit of 200 runs per sweep", () => {
    const p = PAPER_SWEEP_QUICK;
    expect(p.sizes.length * p.variants.length * p.ops.length * p.dists.length).toBeLessThanOrEqual(200);
    expect(p.ops).toContain("locate"); // the updates measurement needs it
  });
});
