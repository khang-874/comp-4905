import { describe, expect, it } from "vitest";
import { parseCount } from "./sizes";

describe("parseCount", () => {
  it("reads plain numbers and k / M suffixes", () => {
    expect(parseCount("250000")).toBe(250000);
    expect(parseCount(" 250k ")).toBe(250000);
    expect(parseCount("1.5M")).toBe(1500000);
  });
  it("rejects anything else", () => {
    for (const bad of ["", "abc", "-5", "0", "1e3", "200M", "1k2"]) expect(parseCount(bad)).toBeUndefined();
  });
});
