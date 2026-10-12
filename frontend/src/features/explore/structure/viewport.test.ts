import { describe, expect, it } from "vitest";
import { clampView, HOME, MAX_ZOOM, panBy, toUnit, zoomAt } from "./viewport";

const SIZE = 400;

describe("viewport", () => {
  it("keeps the unit point under the cursor fixed when zooming", () => {
    const before = toUnit(HOME, 300, 120, SIZE);
    const v = zoomAt(HOME, 300, 120, 4, SIZE);
    expect(v.k).toBe(4);
    const after = toUnit(v, 300, 120, SIZE);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });

  it("clamps zoom to [1, MAX_ZOOM]", () => {
    expect(zoomAt(HOME, 0, 0, 0.1, SIZE).k).toBe(1);
    expect(zoomAt(HOME, 0, 0, 1e6, SIZE).k).toBe(MAX_ZOOM);
  });

  it("never pans past the edges of the square", () => {
    const v = zoomAt(HOME, 200, 200, 2, SIZE);
    expect(panBy(v, 1e6, 1e6, SIZE)).toMatchObject({ tx: 0, ty: 0 });
    expect(panBy(v, -1e6, -1e6, SIZE)).toMatchObject({ tx: SIZE - SIZE * 2, ty: SIZE - SIZE * 2 });
  });

  it("home view maps pixels straight to unit space and stays home when zoomed out", () => {
    expect(toUnit(HOME, 100, 200, SIZE)).toEqual([0.25, 0.5]);
    expect(clampView({ k: 1, tx: -50, ty: 30 }, SIZE)).toEqual(HOME);
  });
});
