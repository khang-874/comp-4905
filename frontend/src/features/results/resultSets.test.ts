import { describe, expect, it } from "vitest";
import type { ResultDoc, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";
import { collect } from "@/features/curves/metrics";
import { fitView, setKey, sourcesOf, variantSets, viewsOf } from "./resultSets";

const run = (extra: Partial<Run>, op = "locate"): Run =>
  ({ config: { n: 1000, dist: "uniform", alloc: "arena", op, variant: "baseline" }, ...extra }) as unknown as Run;
const simRun = () =>
  run({
    sim: { tree: { mean_depth0: 3 } },
    sim_models: undefined,
  } as unknown as Partial<Run>);
const src = (name: string, label: string, created: string, runs: Run[], shown = true): Source => ({
  name,
  shown,
  doc: { schema: 1, label, created, runs, machine: { host: "h" } } as unknown as ResultDoc,
});
const mixed = () => run({ mixed: { rows: [{ what: "w" }] } } as unknown as Partial<Run>, "mixed");

describe("variantSets", () => {
  it("puts the seeds of one label in one set", () => {
    const s = [
      src("a.json", "hw5 uniform n=1000000 seed 1", "2026-01-01", [simRun()]),
      src("b.json", "hw5 uniform n=1000000 seed 2", "2026-01-02", [simRun()]),
    ];
    expect(setKey(s[0])).toBe("hw5 uniform n=1000000");
    expect(variantSets(s)).toEqual([
      { key: "hw5 uniform n=1000000", created: "2026-01-02", names: ["a.json", "b.json"] },
    ]);
  });
  it("drops sets with only kd or app runs", () => {
    const s = [
      src("k.json", "kd", "2026-01-01", [run({ kd: {} } as unknown as Partial<Run>)]),
      src("p.json", "app", "2026-01-01", [run({ app: {} } as unknown as Partial<Run>)]),
    ];
    expect(variantSets(s)).toEqual([]);
  });
  it("orders newest first", () => {
    const s = [src("a.json", "old", "2026-01-01", [simRun()]), src("b.json", "new", "2026-02-01", [simRun()])];
    expect(variantSets(s).map((x) => x.key)).toEqual(["new", "old"]);
  });
  it("keeps unsaved sweeps apart by name", () => {
    const s = [
      src("e2e sweep (not saved)", "e2e sweep", "2026-01-01", [simRun()]),
      src("e2e sweep (2, not saved)", "e2e sweep", "2026-01-02", [simRun()]),
    ];
    expect(setKey(s[0])).toBe("e2e sweep (not saved)");
    expect(variantSets(s)).toHaveLength(2);
  });
  it("sourcesOf shows every source of the set", () => {
    const s = [src("a.json", "x seed 1", "d", [simRun()], false), src("b.json", "y", "d", [simRun()], false)];
    const got = sourcesOf(s, "x");
    expect(got.map((g) => [g.name, g.shown])).toEqual([["x", true]]);
  });
});

describe("sourcesOf, saved sets", () => {
  const machineRun = (seed: number) => {
    const r = run({
      sim: { tree: { mean_depth0: 3 }, models: [{ name: "machine", levels: [{ name: "L1" }], miss_per_op: [seed] }] },
    } as unknown as Partial<Run>);
    (r.config as unknown as { seed: number }).seed = seed;
    return r;
  };
  const two = () => [
    src("a.json", "hw5 uniform seed 1", "2026-01-01", [machineRun(1)], false),
    src("b.json", "hw5 uniform seed 2", "2026-01-02", [machineRun(2)], false),
  ];
  it("merges the seed files of a saved set into one source", () => {
    const got = sourcesOf(two(), "hw5 uniform");
    expect(got).toHaveLength(1);
    expect(got[0].name).toBe("hw5 uniform");
    expect(got[0].shown).toBe(true);
    expect(got[0].doc.label).toBe("hw5 uniform");
    expect(got[0].doc.label).not.toContain("seed");
    expect(got[0].doc.created).toBe("2026-01-02");
    expect(got[0].doc.runs).toHaveLength(2);
  });
  it("draws one series per configuration, averaged over the seeds", () => {
    const series = collect(sourcesOf(two(), "hw5 uniform"), "Simulated L1 misses / operation (machine model)");
    expect(series).toHaveLength(1);
    expect(series[0].points[0].count).toBe(2);
    expect(series[0].label).not.toContain("seed");
  });
  it("leaves an unsaved sweep as it is", () => {
    const s = [src("e2e sweep (not saved)", "e2e sweep", "d", [machineRun(1)], false)];
    const got = sourcesOf(s, "e2e sweep (not saved)");
    expect(got[0].name).toBe("e2e sweep (not saved)");
    expect(got[0].doc.label).toBe("e2e sweep");
  });
});

describe("viewsOf", () => {
  it("offers metrics and size views for sim runs only", () => {
    const sim = run({
      sim: { tree: { mean_depth0: 3 }, models: [] },
    } as unknown as Partial<Run>);
    (sim.sim as unknown as { models: unknown[] }).models = [
      { name: "machine", levels: [{ name: "L1" }], miss_per_op: [1], access_per_op: 2 },
    ];
    const v = viewsOf([src("a.json", "x", "d", [sim])]);
    expect(v).toContain("Simulated L1 misses / operation (machine model)");
    expect(v).toContain("view:sizebars");
    for (const x of ["view:churn", "view:mixed", "view:breakdown"]) expect(v).not.toContain(x);
  });
  const machineRun = (variant: string, n = 100000) => {
    const r = run({
      sim: { tree: { mean_depth0: 3 }, models: [{ name: "machine", levels: [{ name: "L1" }], miss_per_op: [1] }] },
    } as unknown as Partial<Run>);
    r.config.variant = variant;
    r.config.n = n;
    return r;
  };
  it("offers no size or baseline views for locate runs with only hw or breakdown", () => {
    const hw = run({ hw: { ns_per_op: 5, counters: {} } } as unknown as Partial<Run>);
    const bd = run({ breakdown: {} } as unknown as Partial<Run>);
    const v = viewsOf([src("a.json", "x", "d", [hw, bd])]);
    expect(v).not.toContain("view:sizebars");
    expect(v).not.toContain("view:vsbaseline");
  });
  it("offers the baseline view only when tower32 and baseline are in a paper group", () => {
    expect(viewsOf([src("a.json", "x", "d", [machineRun("compact")])])).not.toContain("view:vsbaseline");
    const both = viewsOf([src("a.json", "x", "d", [machineRun("baseline"), machineRun("tower32")])]);
    expect(both).toContain("view:vsbaseline");
    expect(both).toContain("view:sizebars");
  });
  it("offers only the mixed view for mixed runs", () => {
    expect(viewsOf([src("a.json", "x", "d", [mixed()])])).toEqual(["view:mixed"]);
  });
});

describe("fitView", () => {
  it("keeps a wanted view that exists, else the first", () => {
    expect(fitView("view:churn", ["a", "view:mixed"])).toBe("a");
    expect(fitView("a", ["a"])).toBe("a");
    expect(fitView("x", [])).toBeUndefined();
  });
});
