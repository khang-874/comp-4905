import { describe, expect, it } from "vitest";
import type { Breakdown, Churn, ResultDoc, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";
import { breakdownByKind, breakdownByLevel, choices, churnSeries, compare, reduction } from "./compare";

const L1 = { name: "L1", block: 64, size: 32768, assoc: 8 };
const LL = { name: "L3", block: 64, size: 4194304, assoc: 16 };
const SIM = "Simulated L1 misses / operation (machine model)";

const run = (variant: string | undefined, op: string, n: number, l1: number, extra: Partial<Run> = {}): Run =>
  ({
    config: { n, dist: "uniform", alloc: "arena", op, variant },
    sim: {
      tree: { mean_depth0: 7 },
      models: [{ name: "machine", levels: [L1, LL], miss_per_op: [l1, l1 / 4], access_per_op: 40 }],
    },
    ...extra,
  }) as unknown as Run;

const source = (runs: Run[], shown = true, name = "a.json"): Source => ({
  name,
  shown,
  doc: { machine: { host: "h" }, label: "", runs } as unknown as ResultDoc,
});

describe("compare", () => {
  const sources = [
    source([
      run("baseline", "locate", 1000, 20),
      run("tower32", "locate", 1000, 9),
      run("baseline", "nn", 1000, 50),
      run("tower32", "nn", 1000, 30),
      run("tower32", "locate", 5000, 11),
      run(undefined, "insert", 1000, 25), // an old file: no variant means baseline
    ]),
  ];
  const where = { n: 1000, dist: "uniform", alloc: "arena" };

  it("lists what can be compared", () => {
    expect(choices(sources)).toEqual({ ns: [1000, 5000], dists: ["uniform"], allocs: ["arena"] });
  });
  it("fills one cell per operation and variant, operations and variants in a fixed order", () => {
    const d = compare(sources, SIM, where);
    expect(d.variants).toEqual(["baseline", "tower32"]);
    expect(d.rows.map((r) => r.op)).toEqual(["locate", "insert", "nn"]);
    expect(d.rows[0].values.get("tower32")).toBe(9);
    expect(d.rows[1].values.get("baseline")).toBe(25);
    expect(d.rows[1].values.has("tower32")).toBe(false);
  });
  it("leaves out other sizes and unticked sets, and the first set wins a duplicate cell", () => {
    expect(compare(sources, SIM, { ...where, n: 5000 }).rows.length).toBe(1);
    expect(compare([source([run("baseline", "locate", 1000, 20)], false)], SIM, where).rows).toEqual([]);
    const two = [
      source([run("baseline", "locate", 1000, 1)], true, "new"),
      source([run("baseline", "locate", 1000, 2)]),
    ];
    expect(compare(two, SIM, where).rows[0].values.get("baseline")).toBe(1);
  });
  it("averages runs of one set that differ only in seed", () => {
    const seeded = [source([run("baseline", "locate", 1000, 20), run("baseline", "locate", 1000, 22)], true, "x.json")];
    expect(compare(seeded, SIM, where).rows[0].values.get("baseline")).toBe(21);
  });
  it("computes how much smaller a value is", () => {
    expect(reduction(20, 9)).toBeCloseTo(55);
    expect(reduction(20, 30)).toBeCloseTo(-50);
    expect(reduction(undefined, 3)).toBeUndefined();
    expect(reduction(0, 3)).toBeUndefined();
  });
});

const breakdown = (l1: number[], kinds: [number, number]): Breakdown =>
  ({
    cache_levels: ["L1", "L3"],
    by_skip_level: l1.map((m, level) => ({ level, events: 4, misses: [m, m / 2] })),
    by_kind: {
      internal: { events: 1, misses: [kinds[0], kinds[0] / 2] },
      leaf: { events: 1, misses: [kinds[1], kinds[1] / 2] },
    },
    total: { events: 1, misses: [kinds[0] + kinds[1], (kinds[0] + kinds[1]) / 2] },
    distinct_blocks: 30,
  }) as unknown as Breakdown;

describe("breakdown", () => {
  const sources = [
    source([
      run("baseline", "locate", 1000, 20, { breakdown: breakdown([2, 2, 1], [4, 1]) }),
      run("tower32", "locate", 1000, 9, { breakdown: breakdown([1, 1], [2, 0]) }),
    ]),
  ];
  const where = { n: 1000, dist: "uniform", alloc: "arena", op: "locate" };
  it("lines up skip levels across variants and picks the cache level", () => {
    const d = breakdownByLevel(sources, where, 0);
    expect(d.variants).toEqual(["baseline", "tower32"]);
    expect(d.cacheLevels).toEqual(["L1", "L3"]);
    expect(d.rows.map((r) => r.level)).toEqual([0, 1, 2]);
    expect(d.rows[2].values.get("baseline")).toBe(1);
    expect(d.rows[2].values.has("tower32")).toBe(false);
    expect(breakdownByLevel(sources, where, 1).rows[0].values.get("baseline")).toBe(1);
  });
  it("totals by node kind", () => {
    const k = breakdownByKind(sources, where, 0);
    expect(k.map((x) => x.variant)).toEqual(["baseline", "tower32"]);
    expect(k[0]).toMatchObject({ internal: 4, leaf: 1, total: 5 });
  });
  it("is empty when no run has a breakdown", () => {
    expect(breakdownByLevel([source([run("baseline", "locate", 1000, 20)])], where, 0).rows).toEqual([]);
  });
});

const churn = (relayout: boolean): Churn =>
  ({
    points: [
      { updates: 0, fraction: 0, models: [{ name: "machine", levels: [L1, LL], miss_per_op: [9, 2] }] },
      { updates: 2000, fraction: 2, models: [{ name: "machine", levels: [L1, LL], miss_per_op: [11, 2.5] }] },
      ...(relayout
        ? [
            {
              updates: 2000,
              fraction: 2,
              relayout: true,
              relayout_ms: 140,
              models: [{ name: "machine", levels: [L1, LL], miss_per_op: [9.2, 2] }],
            },
          ]
        : []),
    ],
  }) as unknown as Churn;

describe("churn", () => {
  const sources = [
    source([
      run("baseline", "locate", 1000, 20, { churn: churn(false) }),
      run("tower32", "locate", 1000, 9, { churn: churn(true) }),
      run("tower32", "nn", 1000, 9, { churn: churn(true) }), // only locate counts
    ]),
  ];
  const where = { n: 1000, dist: "uniform", alloc: "arena" };
  it("makes a line per variant and a one-point series for a relayout", () => {
    const { series, relayoutMs, cacheLevels } = churnSeries(sources, where, 0);
    expect(series.map((s) => s.label)).toEqual(["baseline", "tower32", "tower32 after a relayout"]);
    expect(series[1].points).toEqual([
      { x: 0, v: 9 },
      { x: 2, v: 11 },
    ]);
    expect(series[2]).toMatchObject({ relayout: true, points: [{ x: 2, v: 9.2 }] });
    expect(relayoutMs.get("tower32")).toBe(140);
    expect(cacheLevels).toEqual(["L1", "L3"]);
  });
  it("reads the chosen cache level", () => {
    expect(churnSeries(sources, where, 1).series[0].points[0].v).toBe(2);
  });
});
