import { describe, expect, it } from "vitest";
import type { Breakdown, ResultDoc, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";
import { oneLocate, perLevelLines, sizeBars, vsBaseline } from "./figures";

const L1 = { name: "L1", block: 64, size: 32768, assoc: 8 };
const LL = { name: "L3", block: 64, size: 4194304, assoc: 16 };

interface Opts {
  variant?: string;
  n?: number;
  seed?: number;
  dist?: string;
  dataset?: string;
  l1?: number;
  ll?: number;
  hw?: { l1: number | null; ns: number } | null;
  breakdown?: Partial<Breakdown>;
  op?: string;
}

const run = (o: Opts): Run =>
  ({
    config: {
      n: o.n ?? 100000,
      dist: o.dist ?? "uniform",
      dataset: o.dataset,
      alloc: "arena",
      op: o.op ?? "locate",
      variant: o.variant,
      seed: o.seed ?? 1,
    },
    sim: {
      tree: { mean_depth0: 7 },
      models: [{ name: "machine", levels: [L1, LL], miss_per_op: [o.l1 ?? 10, o.ll ?? 2], access_per_op: 40 }],
    },
    ...(o.hw
      ? {
          hw: {
            ops: 1,
            repeats: 1,
            ns_per_op: o.hw.ns,
            counters: { "L1d-load-misses": o.hw.l1 === null ? null : { per_op: o.hw.l1, runs: [], min_running: 1 } },
          },
        }
      : {}),
    ...(o.breakdown ? { breakdown: o.breakdown } : {}),
  }) as unknown as Run;

const source = (runs: Run[], shown = true): Source => ({
  name: "a.json",
  shown,
  doc: { machine: { host: "h" }, label: "", runs } as unknown as ResultDoc,
});

const bd = (nodes: number | undefined, blocks: number | undefined, byLevel: number[][] = []): Partial<Breakdown> => ({
  ops: 1000,
  cache_levels: ["L1", "L2", "L3"],
  distinct_nodes: nodes as number,
  distinct_blocks: blocks as number,
  by_skip_level: byLevel.map((m, level) => ({ level, events: 1, misses: m })),
});

describe("sizeBars", () => {
  const s = source([
    run({ variant: "baseline", n: 1000, seed: 1, l1: 20, ll: 4 }),
    run({ variant: "baseline", n: 1000, seed: 2, l1: 22, ll: 6 }),
    run({ variant: "tower32", n: 1000, l1: 9, ll: 1 }),
    run({ variant: "tower32", n: 5000, l1: 11, ll: 2 }),
    run({ variant: "tower32", n: 5000, l1: 99, op: "insert" }),
  ]);
  it("averages seeds", () => {
    expect(sizeBars([s], "L1", ["baseline", "tower32"], [1000])).toEqual([
      { n: 1000, values: { baseline: 21, tower32: 9 } },
    ]);
  });
  it("takes the last level of the machine model", () => {
    expect(sizeBars([s], "last", ["baseline", "tower32"], [1000, 5000])).toEqual([
      { n: 1000, values: { baseline: 5, tower32: 1 } },
      { n: 5000, values: { baseline: undefined, tower32: 2 } },
    ]);
  });
  it("skips hidden sets and runs without sim", () => {
    const bare = { config: { n: 1000, dist: "uniform", alloc: "arena", op: "locate" } } as unknown as Run;
    expect(sizeBars([source([bare]), { ...s, shown: false }], "L1", ["baseline"], [1000])).toEqual([
      { n: 1000, values: { baseline: undefined } },
    ]);
  });
});

describe("oneLocate", () => {
  const s = source([
    run({ variant: "baseline", breakdown: bd(36.4, 36.4) }),
    run({ variant: "tower32", breakdown: bd(27.8, 18.5) }),
    run({ variant: "compact" }),
    run({ variant: "compact32", breakdown: bd(undefined, undefined) }),
  ]);
  it("reads nodes and blocks (the paper's numbers)", () => {
    expect(oneLocate([s], ["baseline", "tower32"], 100000)).toEqual([
      { variant: "baseline", nodes: 36.4, blocks: 36.4 },
      { variant: "tower32", nodes: 27.8, blocks: 18.5 },
    ]);
  });
  it("leaves fields undefined for older files, without throwing", () => {
    expect(oneLocate([s], ["compact", "compact32", "none"], 100000)).toEqual([
      { variant: "compact", nodes: undefined, blocks: undefined },
      { variant: "compact32", nodes: undefined, blocks: undefined },
      { variant: "none", nodes: undefined, blocks: undefined },
    ]);
  });
});

describe("perLevelLines", () => {
  // The server already reports misses per operation, so they are read as they are.
  const s = source([
    run({
      variant: "baseline",
      breakdown: bd(1, 1, [
        [5, 3, 1],
        [2, 1, 0.5],
        [1, 0, 0],
      ]),
    }),
    run({
      variant: "tower32",
      breakdown: bd(1, 1, [
        [4, 2, 1],
        [1, 1, 0.5],
      ]),
    }),
    run({ variant: "compact" }),
  ]);
  it("gives one point per skip level, undefined where a variant has none", () => {
    expect(perLevelLines([s], ["baseline", "tower32", "compact"], 100000, "L1")).toEqual([
      { level: 0, values: { baseline: 5, tower32: 4, compact: undefined } },
      { level: 1, values: { baseline: 2, tower32: 1, compact: undefined } },
      { level: 2, values: { baseline: 1, tower32: undefined, compact: undefined } },
    ]);
  });
  it("picks the cache level by name", () => {
    expect(perLevelLines([s], ["baseline"], 100000, "L2")[0].values.baseline).toBe(3);
    expect(perLevelLines([s], ["baseline"], 100000, "L9")[0].values.baseline).toBeUndefined();
  });
});

describe("vsBaseline", () => {
  const groups = ["uniform 100k", "uniform 1M", "GeoNames 1M", "taxi 1M"];
  const runs = [
    run({ variant: "baseline", seed: 1, l1: 20, hw: { l1: 10, ns: 100 } }),
    run({ variant: "baseline", seed: 2, l1: 20, hw: { l1: 10, ns: 100 } }),
    run({ variant: "tower32", seed: 1, l1: 10, hw: { l1: 5, ns: 80 } }),
    run({ variant: "tower32", seed: 2, l1: 10, hw: { l1: 7, ns: 80 } }),
    run({ variant: "baseline", n: 1000000, l1: 30, hw: { l1: 20, ns: 200 } }),
    run({ variant: "tower32", n: 1000000, l1: 15, hw: { l1: null, ns: 150 } }),
    run({ variant: "baseline", n: 1000000, dist: "csv", dataset: "geonames-2m.csv", l1: 8 }),
    run({ variant: "tower32", n: 1000000, dist: "csv", dataset: "geonames-2m.csv", l1: 4 }),
  ];
  const out = vsBaseline([source(runs)], "tower32", "baseline", groups);

  it("gives percent less, in the order given", () => {
    expect(out.map((g) => g.group)).toEqual(groups);
    expect(out[0].group).toBe("uniform 100k");
    expect(out[0].simL1).toBeCloseTo(50);
    expect(out[0].hwL1).toBeCloseTo(40);
    expect(out[0].time).toBeCloseTo(20);
  });
  it("an unreadable counter is undefined, never 0 or 100", () => {
    expect(out[1]).toEqual({ group: "uniform 1M", simL1: 50, hwL1: undefined, time: 25 });
  });
  it("assigns data sets by name and leaves missing hardware undefined", () => {
    expect(out[2]).toEqual({ group: "GeoNames 1M", simL1: 50, hwL1: undefined, time: undefined });
  });
  it("keeps a group without runs, all undefined", () => {
    expect(out[3]).toEqual({ group: "taxi 1M", simL1: undefined, hwL1: undefined, time: undefined });
  });
  it("is undefined when any seed lacks the counter", () => {
    const r = [
      run({ variant: "baseline", seed: 1, hw: { l1: 10, ns: 1 } }),
      run({ variant: "baseline", seed: 2, hw: { l1: 10, ns: 1 } }),
      run({ variant: "tower32", seed: 1, hw: { l1: 5, ns: 1 } }),
      run({ variant: "tower32", seed: 2, hw: null }),
    ];
    expect(vsBaseline([source(r)], "tower32", "baseline", ["uniform 100k"])[0].hwL1).toBeUndefined();
  });
});
