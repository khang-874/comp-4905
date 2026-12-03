// The settings the report's experiments use, at a quick size, for the "Paper settings (quick)" buttons of the Compare
// variants and Compare with libraries tabs. A reader who cloned the repository presses one button to choose the
// paper's settings, then runs them on their own machine (minutes at these sizes). The full sizes (100,000 and
// 1,000,000 points, two seeds, a quiet machine) are run with the scripts in scripts/; see the report's section 9.3.
// Plain data and functions, no React.

import type { PlanInput } from "./kdPlan";

// Compare variants: the five variants on the operations of report sections 6.1 and 6.2. Smaller sizes than the paper's
// (which go to 1,000,000) so that a run takes minutes; the trends between the variants already show at 100,000.
export const PAPER_SWEEP_QUICK = {
  dim: 2,
  sizes: ["10000", "30000", "100000"],
  variants: ["baseline", "compact", "compact32", "tower32", "tombstone32"],
  ops: ["locate", "insert", "erase", "range", "nn"],
  dists: ["uniform", "clustered"],
  seeds: 1,
};

// Compare with libraries: tower32 against nanoflann (report section 6.3, findings "Against a kd-tree") with the tuned
// leaf size 20 (findings "Tuning the kd-tree's leaf size"), and PCL's octree at its automatic depth (section 6.5, as
// part 1 of scripts/run_pcl.sh).
export const PAPER_KD_QUICK: PlanInput = {
  source: "generated",
  sizes: [100000],
  dists: ["uniform", "clustered"],
  dim: 2,
  modes: ["data", "uniform"], // queries at stored points and at random points
  seeds: [1],
  leaves: [20],
  pcl: true,
  depths: [0], // automatic depth
};

// Keep only the names this server offers (an older server may lack a variant or a distribution), in the preset's
// order.
export function offered(wanted: string[], available: string[]): string[] {
  return wanted.filter((w) => available.includes(w));
}
