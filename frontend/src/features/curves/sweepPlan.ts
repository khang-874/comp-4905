// What a sweep will run: how many runs, roughly how long, what to call it. Plain functions, no React. The estimate is
// for the message under the Run button; it only needs to be the right order of magnitude.

export interface SweepPlan {
  dim: number;
  sizes: number[];
  dists: string[];
  allocs: string[]; // as sent: ["arena"] when any variant other than the baseline is chosen
  variants: string[];
  ops: string[];
  seeds: number;
}

// The server refuses a sweep of more runs than this (per seed: each seed is its own request).
export const MAX_RUNS = 200;

export const runsPerSeed = (p: SweepPlan) =>
  p.sizes.length * p.dists.length * p.allocs.length * p.variants.length * p.ops.length;

// Seconds of one run of a 2D sweep (simulation, miss breakdown and hardware counters), and of the extra update
// measurement that locate runs get. Timed with sqt_bench on the laptop, 2026-12-03, at 10,000, 100,000 and 1,000,000
// points (about 0.7, 2.7 and 23 s; updates 1, 2.3 and 16 s): close to linear in n. 3D has no counters (about 2/3).
const runSeconds = (n: number, dim: number) => (0.5 + 2.2e-5 * n) * (dim === 3 ? 0.67 : 1);
const updateSeconds = (n: number) => 0.8 + 1.5e-5 * n;

export function estimateSweepSeconds(p: SweepPlan): number {
  const perSize = p.dists.length * p.allocs.length * p.variants.length;
  const updates = p.dim === 2 && p.ops.includes("locate"); // as the form sends `churn`
  const one = p.sizes.reduce(
    (t, n) => t + perSize * (p.ops.length * runSeconds(n, p.dim) + (updates ? updateSeconds(n) : 0)),
    0,
  );
  return one * p.seeds;
}

// "about 40 s", "about 5 min", "about 1.5 h".
export function fmtDuration(seconds: number): string {
  if (seconds < 90) return `about ${Math.max(1, Math.round(seconds))} s`;
  if (seconds < 90 * 60) return `about ${Math.round(seconds / 60)} min`;
  return `about ${(seconds / 3600).toFixed(1)} h`;
}

export const defaultSweepName = (now: Date) => `sweep ${now.toTimeString().slice(0, 8)}`;
