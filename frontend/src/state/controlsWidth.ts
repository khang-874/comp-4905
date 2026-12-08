// Width of the controls card on the left, shared by every tab that has one and kept across reloads.

import { create } from "zustand";

export const MIN_WIDTH = 260;
export const MAX_WIDTH = 640;
export const DEFAULT_WIDTH = 330;
const KEY = "controls-width";

export const clampWidth = (w: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w)));

function read(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v ? clampWidth(v) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH; // storage blocked: the width only lasts for the visit
  }
}

export const useControlsWidth = create<{ width: number; setWidth(w: number): void }>((set) => ({
  width: read(),
  setWidth(w) {
    const width = clampWidth(w);
    set({ width });
    try {
      localStorage.setItem(KEY, String(width));
    } catch {
      /* not saved */
    }
  },
}));
