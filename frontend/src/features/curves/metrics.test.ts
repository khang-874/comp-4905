import { describe, expect, it } from "vitest";
import type { ResultDoc, Run } from "@/api/client";
import { allMetrics, collect, metricsOf, type Source } from "./metrics";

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
      { n: 1000, v: 5 },
      { n: 3000, v: 6 },
    ]);
  });
  it("adds the host only when sources come from several machines, and the label when set", () => {
    const s = collect([source("a", "", [run(1000, "malloc", 5)]), source("b", "veb", [run(1000, "malloc", 4)])], SIM);
    expect(s.map((x) => x.label)).toEqual(["a · uniform · malloc · locate", "b · uniform · malloc · locate · veb"]);
  });
  it("ignores unticked sources", () => {
    const sources = [
      source("a", "", [run(1000, "malloc", 5, false)]),
      source("b", "", [run(1000, "malloc", 4)], false),
    ];
    expect(collect(sources, SIM).length).toBe(1);
    expect(allMetrics(sources)).not.toContain("Measured time / operation (ns)");
  });
});
