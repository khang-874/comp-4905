// What the shown locate runs offer to the figure views: the variants and sizes present, and the size to start at.
// Plain functions, no React.

import type { Source } from "@/features/curves/metrics";
import { VARIANTS, variantOf } from "./compare";

const runs = (sources: Source[]) =>
  sources.filter((s) => s.shown).flatMap((s) => s.doc.runs.filter((r) => r.config.op === "locate"));

// Variants in the usual order, then any other by name.
export function locateVariants(sources: Source[]): string[] {
  const found = new Set(runs(sources).map(variantOf));
  return [...VARIANTS.filter((v) => found.has(v)), ...[...found].filter((v) => !VARIANTS.includes(v)).sort()];
}

export function locateSizes(sources: Source[]): number[] {
  return [...new Set(runs(sources).map((r) => r.config.n))].sort((a, b) => a - b);
}

// The wanted size when the data has it, otherwise the largest one present.
export function pickSize(want: number | undefined, sizes: number[]): number | undefined {
  return want !== undefined && sizes.includes(want) ? want : sizes[sizes.length - 1];
}

// "n/a" label for a value that is undefined, the number otherwise.
export const orNA = (v: number | undefined, f: (x: number) => string): string => (v === undefined ? "n/a" : f(v));
