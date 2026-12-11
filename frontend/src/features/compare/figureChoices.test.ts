import { describe, expect, it } from "vitest";
import type { ResultDoc, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";
import { locateSizes, locateVariants, orNA, pickSize } from "./figureChoices";

const run = (variant: string, n: number, op = "locate"): Run =>
  ({ config: { n, dist: "uniform", alloc: "arena", op, variant } }) as unknown as Run;
const src = (runs: Run[], shown = true): Source =>
  ({ shown, doc: { runs } as unknown as ResultDoc }) as unknown as Source;

describe("figureChoices", () => {
  const s = [
    src([run("tower32", 1000), run("baseline", 100), run("zz", 100), run("compact", 5, "insert")]),
    src([run("x", 7)], false),
  ];
  it("lists variants in the usual order, locate runs of shown sets only", () => {
    expect(locateVariants(s)).toEqual(["baseline", "tower32", "zz"]);
    expect(locateSizes(s)).toEqual([100, 1000]);
  });
  it("picks the wanted size or the largest", () => {
    expect(pickSize(100, [100, 1000])).toBe(100);
    expect(pickSize(5, [100, 1000])).toBe(1000);
    expect(pickSize(5, [])).toBeUndefined();
  });
  it("writes n/a for undefined, never 0", () => {
    expect(orNA(undefined, String)).toBe("n/a");
    expect(orNA(0, String)).toBe("0");
  });
});
