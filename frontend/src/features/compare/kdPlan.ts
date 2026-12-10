// What the kd runner will run: the combinations of the chosen settings, how long they take, what to call the run.
// Plain functions, no React.

export interface PlanInput {
  source: "generated" | "dataset";
  sizes: number[];
  dists: string[]; // generated points only
  dim: 2 | 3; // generated points only: a data set is as many-dimensional as its file
  dataset?: { name: string; max_n: number; dim: 2 | 3 }; // the data set, when source is "dataset"
  modes: string[]; // "data" (queries at stored points) or "uniform" (at random points)
  seeds: number[];
  leaves: number[];
  pcl: boolean;
  depths: number[]; // PCL octree depths, 0 = automatic; used only when pcl is on
  shortcuts: boolean[]; // tower32's whole-cell shortcut off and/or on
}

export interface PlanRun {
  n: number;
  dist: string; // a distribution name, or "csv" for a data set
  dataset?: string;
  dim: 2 | 3;
  mode: string;
  seed: number;
  leaf: number;
  depth: number;
  shortcut: boolean;
}

// The sizes a data set can hold (it needs n stored and n held-out points) and those it cannot.
export function clampSizes(sizes: number[], maxN: number) {
  return { kept: sizes.filter((n) => n <= maxN), dropped: sizes.filter((n) => n > maxN) };
}

export function planRuns(p: PlanInput): PlanRun[] {
  const onFile = p.source === "dataset";
  if (onFile && !p.dataset) return [];
  const sizes = onFile ? clampSizes(p.sizes, p.dataset!.max_n).kept : p.sizes;
  const dists = onFile ? ["csv"] : p.dists;
  const depths = p.pcl ? p.depths : [0];
  const dim = onFile ? p.dataset!.dim : p.dim;
  return sizes.flatMap((n) =>
    dists.flatMap((dist) =>
      p.modes.flatMap((mode) =>
        p.seeds.flatMap((seed) =>
          p.leaves.flatMap((leaf) =>
            depths.flatMap((depth) =>
              p.shortcuts.map((shortcut) => ({
                n,
                dist,
                dim,
                mode,
                seed,
                leaf,
                depth,
                shortcut,
                ...(onFile ? { dataset: p.dataset!.name } : {}),
              })),
            ),
          ),
        ),
      ),
    ),
  );
}

// Rough seconds of one run at each size, for the message while it runs.
const SECONDS: Record<number, number> = { 10000: 1, 100000: 6, 1000000: 50 };
const seconds = (n: number) => SECONDS[n] ?? (n <= 10000 ? 1 : n <= 100000 ? 6 : 50 * (n / 1000000));
// Measured on the PC at 2,000,000 points: 104 s on uniform points, 655 s on clustered ones (PCL's large boxes). Other
// skewed sets were not timed at that size; they are taken to be as slow. A data set is taken to be skewed too.
const SKEWED = ["clustered", "ring", "zipf", "csv"];

export function estimateSeconds(runs: PlanRun[], pcl: boolean): number {
  return runs.reduce((t, r) => t + seconds(r.n) * (pcl && SKEWED.includes(r.dist) && r.n >= 1000000 ? 6 : 1), 0);
}

export const defaultRunName = (now: Date) => `kd run ${now.toTimeString().slice(0, 8)}`;

// The name an uploaded file gets on the server: the file's own name with anything the server would refuse replaced, at
// most 64 characters before ".csv", not starting with a dot.
export function uploadName(fileName: string): string {
  const stem = fileName
    .replace(/\.(csv|txt)$/i, "")
    .replace(/[^A-Za-z0-9_.-]/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 60);
  return `${stem || "data"}.csv`;
}
