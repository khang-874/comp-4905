import { describe, expect, it } from "vitest";
import { hexToRgb, ramp, servedColor } from "./colors";
import { bytes, fieldName, fmt, fmtN, servedLabel } from "./format";

describe("colors", () => {
  it("ramp clamps and runs light to dark", () => {
    expect(ramp(-1)).toBe(ramp(0));
    expect(ramp(2)).toBe(ramp(1));
    expect(ramp(0)).not.toBe(ramp(1));
  });
  it("servedColor: hit is the light end, memory the dark end", () => {
    expect(servedColor(0, 3)).toBe(ramp(0));
    expect(servedColor(3, 3)).toBe(ramp(1));
    expect(servedColor(0, 0)).toBe(ramp(1));
  });
  it("hexToRgb", () => {
    expect(hexToRgb("#ff0080")).toEqual([1, 0, 128 / 255]);
  });
});

describe("format", () => {
  it("bytes", () => {
    expect(bytes(64)).toBe("64 B");
    expect(bytes(32768)).toBe("32 KiB");
    expect(bytes(1.5 * 2 ** 20)).toBe("1.5 MiB");
    expect(bytes(2 ** 30)).toBe("1 GiB");
  });
  it("fieldName follows the 2D node layout", () => {
    expect(fieldName(0, 64, 64)).toBe("whole node");
    expect(fieldName(8, 8, 64)).toBe("header (cell, level)");
    expect(fieldName(16, 8, 64)).toBe("parent pointer");
    expect(fieldName(24, 8, 64)).toBe("down pointer");
    expect(fieldName(48, 8, 64)).toBe("child pointer 2");
  });
  it("fieldName follows the 32-byte layout of compact32 and tower32", () => {
    expect(fieldName(0, 32, 32, "tower32")).toBe("whole node");
    expect(fieldName(0, 8, 32, "tower32")).toBe("corner");
    expect(fieldName(8, 2, 32, "compact32")).toBe("header (level, child count)");
    expect(fieldName(12, 4, 32, "tower32")).toBe("down reference");
    expect(fieldName(24, 4, 32, "tower32")).toBe("child reference 2");
    expect(fieldName(0, 8, 32, "tower32", true)).toBe("leaf (the point)");
  });
  it("servedLabel", () => {
    const levels = [{ name: "L1" }, { name: "L2" }];
    expect(servedLabel(0, levels)).toBe("L1 hit");
    expect(servedLabel(1, levels)).toBe("L2 hit");
    expect(servedLabel(2, levels)).toBe("memory (missed every level)");
    expect(servedLabel(1, [{ name: "ideal" }])).toBe("miss");
  });
  it("fmt and fmtN", () => {
    expect([fmt(1.234), fmt(12.34), fmt(123.4)]).toEqual(["1.23", "12.3", "123"]);
    expect([fmtN(500), fmtN(3000), fmtN(1500000)]).toEqual(["500", "3k", "1.5M"]);
  });
});
