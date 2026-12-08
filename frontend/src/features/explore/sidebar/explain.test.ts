import { describe as suite, expect, it } from "vitest";
import type { Events, OpInfo } from "@/api/client";
import { describe, levelsVisited } from "./explain";

const ev = { level: [5, 5, 3, 3, 0, 0], access: [0, 0, 0, 1, 0, 3] } as unknown as Events;

suite("explain", () => {
  it("describes every operation the form offers", () => {
    for (const op of ["locate", "insert", "erase", "range", "range_ball", "range_critical", "nn"]) {
      expect(describe(op).length).toBeGreaterThan(40);
    }
    expect(describe("nothing")).toBe("");
  });
  it("gives the highest and lowest skip level of the reads", () => {
    expect(levelsVisited(ev, { first: 0, count: 6 } as OpInfo)).toEqual({ top: 5, bottom: 0 });
    expect(levelsVisited(ev, { first: 2, count: 2 } as OpInfo)).toEqual({ top: 3, bottom: 3 }); // the write is skipped
    expect(levelsVisited(ev, { first: 3, count: 1 } as OpInfo)).toBeNull();
  });
});
