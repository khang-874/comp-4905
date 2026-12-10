import { describe, expect, it } from "vitest";
import { clampSizes, defaultRunName, estimateSeconds, planRuns, uploadName, type PlanInput } from "./kdPlan";

const base: PlanInput = {
  source: "generated",
  sizes: [10000, 100000],
  dists: ["uniform", "clustered"],
  modes: ["data", "uniform"],
  seeds: [1],
  leaves: [20],
  pcl: false,
  depths: [0, 8],
  dim: 2,
  shortcuts: [true],
};

describe("kd run plan", () => {
  it("makes the product of the chosen settings, with no PCL depths when PCL is off", () => {
    const runs = planRuns(base);
    expect(runs).toHaveLength(8);
    expect(runs.every((r) => r.depth === 0 && r.dataset === undefined)).toBe(true);
    expect(planRuns({ ...base, pcl: true })).toHaveLength(16);
  });

  it("planRuns crosses shortcuts", () => {
    const runs = planRuns({ ...base, sizes: [1000], dists: ["uniform"], modes: ["data"], shortcuts: [false, true] });
    expect(runs.map((r) => r.shortcut)).toEqual([false, true]);
    expect(runs.every((r) => r.n === 1000)).toBe(true);
  });

  it("runs a data set at the sizes it allows, whatever distributions are ticked", () => {
    const runs = planRuns({
      ...base,
      source: "dataset",
      sizes: [1000, 5000],
      dataset: { name: "taxi.csv", max_n: 2000, dim: 2 },
      modes: ["data"],
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ n: 1000, dataset: "taxi.csv", dist: "csv", mode: "data" });
  });

  it("carries the dimension: chosen for generated points, the file's for a data set", () => {
    expect(planRuns({ ...base, dim: 3 }).every((r) => r.dim === 3)).toBe(true);
    expect(planRuns(base).every((r) => r.dim === 2)).toBe(true);
    const onFile = planRuns({
      ...base,
      source: "dataset",
      dim: 2, // the chosen dimension is for generated points only
      sizes: [1000],
      dataset: { name: "cube.csv", max_n: 2000, dim: 3 },
      modes: ["data"],
    });
    expect(onFile[0].dim).toBe(3);
  });

  it("has no runs for a data set source without a data set", () => {
    expect(planRuns({ ...base, source: "dataset" })).toHaveLength(0);
  });

  it("splits the sizes a data set cannot hold from those it can", () => {
    expect(clampSizes([1000, 5000], 2000)).toEqual({ kept: [1000], dropped: [5000] });
  });

  it("estimates the seconds like the old runner: by size, six times longer for PCL on big skewed sets", () => {
    expect(
      estimateSeconds(
        [{ n: 100000, dist: "uniform", dim: 2, mode: "data", seed: 1, leaf: 20, depth: 0, shortcut: true }],
        false,
      ),
    ).toBe(6);
    expect(
      estimateSeconds(
        [{ n: 1000000, dist: "clustered", dim: 2, mode: "data", seed: 1, leaf: 20, depth: 0, shortcut: true }],
        true,
      ),
    ).toBe(300);
    expect(
      estimateSeconds(
        [{ n: 1000000, dist: "clustered", dim: 2, mode: "data", seed: 1, leaf: 20, depth: 0, shortcut: true }],
        false,
      ),
    ).toBe(50);
  });

  it("names a run by the time it started", () => {
    expect(defaultRunName(new Date(2026, 10, 29, 13, 5, 9))).toBe("kd run 13:05:09");
  });

  it("turns a file name into one the server accepts", () => {
    expect(uploadName("taxi.csv")).toBe("taxi.csv");
    expect(uploadName("My Taxi (2014).csv")).toBe("My_Taxi__2014_.csv");
    expect(uploadName(".hidden.txt")).toBe("hidden.csv");
    expect(uploadName("../../x.csv")).toBe("____x.csv"); // the server refuses ".." in a name
    expect(uploadName("a".repeat(100) + ".csv")).toBe("a".repeat(60) + ".csv");
    expect(uploadName("")).toBe("data.csv");
  });
});
