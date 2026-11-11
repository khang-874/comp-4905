import { describe, expect, it } from "vitest";
import type { ResultDoc, Run } from "@/api/client";
import {
  allMetrics,
  collect,
  facets,
  filterSources,
  metricsOf,
  NOTHING_EXCLUDED,
  summarize,
  type Source,
} from "./metrics";

const L1 = { name: "L1", block: 64, size: 32768, assoc: 8 };
const run = (n: number, alloc: string, miss: number, hw = true): Run =>
  ({
    config: { n, dist: "uniform", alloc, op: "locate" },
    sim: {
      tree: { mean_depth0: 7 },
      models: [
        { name: "machine", levels: [L1], miss_per_op: [miss], access_per_op: 40 },
        { name: "ideal B=64 M=32768", levels: [L1], miss_per_op: [miss * 2], access_per_op: 40 },
      ],
    },
    hw: hw ? { ns_per_op: 100, counters: { "L1d-load-misses": { per_op: 3 }, "LLC-load-misses": null } } : undefined,
  }) as unknown as Run;

const source = (host: string, label: string, runs: Run[], shown = true): Source => ({
  name: `${host}.json`,
  shown,
  doc: { machine: { host }, label, runs } as unknown as ResultDoc,
});

const SIM = "Simulated L1 misses / operation (machine model)";

describe("metrics", () => {
  it("names every metric of a run and leaves out unread counters", () => {
    const m = metricsOf(run(1000, "malloc", 5));
    expect(m.get(SIM)).toBe(5);
    expect(m.get("Simulated misses / operation (ideal B=64 M=32768)")).toBe(10);
    expect(m.get("Node-field accesses / operation")).toBe(40);
    expect(m.get("Measured L1d-load-misses / operation")).toBe(3);
    expect(m.has("Measured LLC-load-misses / operation")).toBe(false);
    expect(m.get("Level-0 mean depth")).toBe(7);
  });
  it("groups runs into series sorted by n", () => {
    const s = collect([source("a", "", [run(3000, "malloc", 6), run(1000, "malloc", 5), run(1000, "arena", 2)])], SIM);
    expect(s.map((x) => x.label)).toEqual(["uniform · malloc · locate", "uniform · arena · locate"]);
    expect(s[0].points).toEqual([
      { n: 1000, v: 5, sd: undefined, count: 1 },
      { n: 3000, v: 6, sd: undefined, count: 1 },
    ]);
  });
  it("adds the host only when sources come from several machines, and the label when set", () => {
    const s = collect([source("a", "", [run(1000, "malloc", 5)]), source("b", "veb", [run(1000, "malloc", 4)])], SIM);
    expect(s.map((x) => x.label)).toEqual(["a · uniform · malloc · locate", "b · uniform · malloc · locate · veb"]);
  });
  it("names the variant only when it tells runs apart or is not the baseline", () => {
    const withVariant = (variant: string, miss: number): Run => {
      const r = run(1000, "arena", miss);
      r.config.variant = variant;
      return r;
    };
    const two = collect([source("a", "", [withVariant("baseline", 5), withVariant("tower32", 3)])], SIM);
    expect(two.map((x) => x.label)).toEqual([
      "baseline · uniform · arena · locate",
      "tower32 · uniform · arena · locate",
    ]);
    const one = collect([source("a", "", [withVariant("compact", 4)])], SIM);
    expect(one.map((x) => x.label)).toEqual(["compact · uniform · arena · locate"]);
    const base = collect([source("a", "", [withVariant("baseline", 5)])], SIM);
    expect(base.map((x) => x.label)).toEqual(["uniform · arena · locate"]);
  });
  it("ignores unticked sources", () => {
    const sources = [
      source("a", "", [run(1000, "malloc", 5, false)]),
      source("b", "", [run(1000, "malloc", 4)], false),
    ];
    expect(collect(sources, SIM).length).toBe(1);
    expect(allMetrics(sources)).not.toContain("Measured time / operation (ns)");
  });
  it("keeps two sets with the same settings as two series", () => {
    const sources = [
      { ...source("a", "", [run(1000, "arena", 7)]), name: "sweep 6" },
      { ...source("a", "", [run(1000, "arena", 5)]), name: "sweep 5" },
    ];
    const s = collect(sources, SIM);
    expect(s.map((x) => x.label)).toEqual(["uniform · arena · locate · sweep 6", "uniform · arena · locate · sweep 5"]);
    expect(s.map((x) => x.points[0].v)).toEqual([7, 5]);
  });
  it("leaves out excluded settings and lists the settings of ticked sets", () => {
    const withOp = (op: string, variant: string): Run => {
      const r = run(1000, "arena", 5);
      r.config.op = op;
      r.config.variant = variant;
      return r;
    };
    const sources = [source("a", "", [withOp("locate", "baseline"), withOp("nn", "tower32")])];
    expect(facets(sources)).toEqual({
      variant: ["baseline", "tower32"],
      op: ["locate", "nn"],
      dist: ["uniform"],
      alloc: ["arena"],
    });
    const s = collect(sources, SIM, { ...NOTHING_EXCLUDED, op: ["nn"] });
    expect(s.length).toBe(1);
    expect(s[0].label).toContain("locate");
  });
  it("averages runs that differ only in seed and reports their spread", () => {
    const seeded = (seed: number, miss: number): Run => {
      const r = run(1000, "arena", miss);
      r.config.seed = seed;
      return r;
    };
    const s = collect([source("a", "", [seeded(1, 4), seeded(2, 6), seeded(3, 8)])], SIM);
    expect(s.length).toBe(1);
    expect(s[0].points).toEqual([{ n: 1000, v: 6, sd: 2, count: 3 }]);
  });
  it("summarizes with the sample standard deviation", () => {
    expect(summarize([5])).toEqual({ mean: 5 });
    expect(summarize([2, 4, 4, 4, 5, 5, 7, 9]).sd).toBeCloseTo(2.138, 3);
  });
  it("filters the runs of unticked settings out of every source", () => {
    const src = [source("a", "", [run(1000, "malloc", 5), run(1000, "arena", 2)])];
    const kept = filterSources(src, { ...NOTHING_EXCLUDED, alloc: ["malloc"] });
    expect(kept[0].doc.runs.map((r) => r.config.alloc)).toEqual(["arena"]);
    expect(kept[0].name).toBe("a.json");
    expect(src[0].doc.runs).toHaveLength(2); // the input is left as it was
  });
});
