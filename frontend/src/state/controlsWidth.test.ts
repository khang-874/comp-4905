import { describe, expect, it } from "vitest";
import { clampWidth, DEFAULT_WIDTH, MAX_WIDTH, MIN_WIDTH, useControlsWidth } from "./controlsWidth";

describe("controls width", () => {
  it("stays between the minimum and the maximum", () => {
    expect([100, 400, 5000].map(clampWidth)).toEqual([MIN_WIDTH, 400, MAX_WIDTH]);
  });

  it("is set, clamped, and reset to the default", () => {
    useControlsWidth.getState().setWidth(9999);
    expect(useControlsWidth.getState().width).toBe(MAX_WIDTH);
    useControlsWidth.getState().setWidth(DEFAULT_WIDTH);
    expect(useControlsWidth.getState().width).toBe(DEFAULT_WIDTH);
  });
});
