# Index of result files

Every file in `results/` belongs to one family below, and every family points to the section of `docs/findings.md`
that reads it. `make check-docs` fails if a file's label (without its trailing " seed N") matches no row, or if a row
names a section that does not exist. Add a row when you add a family of files. Do not edit or delete the files
themselves unless asked (`AGENTS.md`).

The first column is a pattern for the label: `*` stands for any text. Files up to 2026-11-13 come from the laptop (host
`archlinux`); later ones say `khang-tran-pc` in their row; give files from another machine their own labels and rows and say which host in the description.

| Label pattern | Files | Date | What it is | Section of `docs/findings.md` |
|---|---|---|---|---|
| `laptop-baseline` | 1 | 2026-10-12 | The first sweep, of the baseline only (locate, simulated and hardware) | Baseline: where the misses of one point location come from |
| `relayout cost` | 5 | 2026-11-07 | Time and cache misses of `relayout()` for 10,000 to 1,000,000 points | What `relayout()` costs, with its own cache misses |
| `amortize` | 15 | 2026-11-09 | Relayout every X·n updates, three sizes | How often to relayout: the amortized cost |
| `build` | 5 | 2026-11-09 | One-pass build against inserts plus relayout | Building the tower layout in one pass |
| `amortize-pair` | 8 | 2026-11-09 | `relayout()` against `bulk_build` as the rebuild | Rebuilding with `bulk_build` instead of `relayout()` |
| `kd3 *` | 16 | 2026-11-09 | First comparison with nanoflann, 100,000 points, 4 distributions | Against a kd-tree (nanoflann), 100,000 points |
| `walk branch-free` | 8 | 2026-11-09 | Cost of a range query per reported point, after the branch-free reporting walk | Why large range queries were slow: mispredicted branches |
| `kd4 *` | 16 | 2026-11-09 | The comparison again after the branch-free reporting walk | Why large range queries were slow: mispredicted branches |
| `walk scan` | 6 | 2026-11-09 | The walk profile with ranges answered from the sorted points | Reporting a whole cell as one run of the Morton order |
| `kd5 *` | 16 | 2026-11-09 | The comparison with the whole-cell shortcut | Reporting a whole cell as one run of the Morton order |
| `kdleaf *` | 20 | 2026-11-11 | nanoflann leaf size 5, 10, 20, 40, 80 at 100,000 points | Tuning the kd-tree's leaf size |
| `mixed` | 2 | 2026-11-11 | Updates mixed with range queries, with and without rebuilds | Updates and the sorted points |
| `kdfast *` | 4 | 2026-11-11 | The branch-free boundary walk on small queries (kept as evidence; reverted; the interface skips it) | Small queries: a branch-free boundary walk did not help |
| `kd1m *` | 8 | 2026-11-11 | The comparison at 1,000,000 points, leaf size 10 and 20 | The comparison at 1,000,000 points |
| `kddist *` | 8 | 2026-11-13 | The comparison on gaussian, exponential, grid, ring and zipf, 100,000 and 1,000,000 points, leaf size 20 | Five more point distributions against the kd-tree |
| `step1 overlay *` | 24 | 2026-11-20 | Erase, insert and locate timed apart, tower32 against nanoflann, sorted-points overlay on and off, 100,000 and 1,000,000 points, uniform and clustered. Host `khang-tran-pc` (i5-10500) | Updates: which half is slow, and what a tombstone could save |
| `step2 kd *` | 8 | 2026-11-20 | The kd comparison with the whole-cell shortcut on and off. Host `khang-tran-pc` | Separating the whole-cell shortcut from the layout |
| `step2 walk *` | 8 | 2026-11-20 | Per-result walk profile with the shortcut on and off. Host `khang-tran-pc` | Separating the whole-cell shortcut from the layout |
| `step2 sim *` | 3 | 2026-11-20 | Simulated misses of range queries on tower32 at range-frac 0.001, 0.01 and 0.1 (0.1 at 100,000 points only). Host `khang-tran-pc` | Separating the whole-cell shortcut from the layout |
| `geoapp *` | 12 | 2026-11-22 | nanoflann against tower32 on GeoNames points (and uniform/zipf controls) and on NYC taxi pickups : nearest neighbour, eps-neighbourhoods, map windows, heat maps, moving points. Host `khang-tran-pc` | A real point set: GeoNames |
| `occ-rule *` | 23 | 2026-11-22 | `--mode app` on the NYC taxi points and three altered copies of them (stretched to the full grid, moved off the 1e-6 degree lattice, both), with the whole-cell shortcut on or off, under the rule before the change (6 files, a binary built before it) and the rule that counts occupied cells (6 control files), then the real runs again under the new rule: GeoNames, taxi, generated uniform and zipf (11 files). Host `khang-tran-pc` | Why the taxi windows did not win |
| `rerun step1 overlay *` | 24 | 2026-11-22 | `step1 overlay *` again under the occupied-cell rule of the whole-cell shortcut (`scripts/run_rerun_clustered.sh`). Host `khang-tran-pc` | Timings re-run under the occupied-cell rule |
| `rerun step2 kd *` | 8 | 2026-11-22 | `step2 kd *` again under the occupied-cell rule, shortcut on and off. Host `khang-tran-pc` | Timings re-run under the occupied-cell rule |
| `rerun step2 walk *` | 8 | 2026-11-22 | `step2 walk *` again under the occupied-cell rule. Host `khang-tran-pc` | Timings re-run under the occupied-cell rule |
| `rerun kddist *` | 4 | 2026-11-22 | The five-distribution comparison (gaussian, exponential, grid, ring, zipf; 100,000 and 1,000,000 points, leaf 20) on the PC under the occupied-cell rule; the `kddist *` files are the laptop's, old rule. Host `khang-tran-pc` | Timings re-run under the occupied-cell rule |
| `sweep5 *` | 36 | 2026-11-22 | Step 5 simulated miss sweeps (machine cache model): baseline, compact, compact32 and tower32 on locate, insert, erase, nn and range, 100,000 and 1,000,000 points, queries at stored points, 2 seeds. 2D on gaussian, exponential, grid, ring and zipf (`sweep5 <dist>`, 20 files); 3D on uniform, clustered, gaussian and zipf (`sweep5 3d <dist>`, 16 files). Range boxes of 0.1% (2D) and 0.3% (3D) of the width. Host `khang-tran-pc` | Step 5: miss sweeps on five distributions, and 3D |
| `tombstone kd` | 8 | 2026-11-22 | tombstone32 against tower32 and nanoflann: erase, insert, queries after updates, rebuild thresholds 0.1, 0.25, 0.5, never. Host `khang-tran-pc` | The tombstone variant: erase cost, query tax and the rebuild threshold |
| `tombstone mixed` | 4 | 2026-11-22 | Rounds of erase-insert pairs and a box query, tombstone thresholds against tower32 rebuild policies, 100,000 points. Host `khang-tran-pc` | The tombstone variant: erase cost, query tax and the rebuild threshold |
| `tombstone misses` | 8 | 2026-11-22 | Simulated misses and times of erase, insert, locate, nn and range, tombstone32 against tower32. Host `khang-tran-pc` | The tombstone variant: erase cost, query tax and the rebuild threshold |
| `tombstone churn *` | 16 | 2026-11-22 | Locate misses after batches of updates, thresholds 0.5 and never. Host `khang-tran-pc` | The tombstone variant: erase cost, query tax and the rebuild threshold |
| `hw5 *` | 16 | 2026-11-22/23 | Step 5 hardware run: `--mode both` (simulated and measured misses) on baseline, compact, compact32 and tower32; locate, nn, erase and range; uniform, GeoNames and NYC taxi at 100,000 and 1,000,000 points, 2 seeds (12 files). The four oldest GeoNames files (`...2026-11-22T23-51-17`, `...23-56-39`, `...2026-11-23T00-02-02`, `...00-07-24`) are labelled n=100000/1000000 but hold all 2,000,000 points (`--n` was ignored for csv input then). Host `khang-tran-pc`, governor `performance`, `perf_event_paranoid` 1 | Step 5, hardware: real counters against the simulator |
| `pcl kd *` | 4 | 2026-11-24 | The kd comparison with PCL's octree added (`--mode kd`): tower32, nanoflann (leaf 20) and PCL 1.14.1 on uniform, clustered, gaussian, exponential, grid, ring and zipf at 100,000 and 1,000,000 points, queries from the data or uniform, seeds 1 and 2 (`scripts/run_pcl.sh`). Host `khang-tran-pc`, pinned to CPU 2 | The skip quadtree against PCL's octree |
| `pcl depth *` | 13 | 2026-11-24 | PCL octree depth sweep at 1,000,000 points: uniform at depth 6, 7, 9, 10 (`pcl depth N`), clustered, zipf and ring at depth 10, 12, 14 (`pcl depth DIST N`). Seed 1, queries from the data. Host `khang-tran-pc` | The skip quadtree against PCL's octree |
| `cmp old *` | 2 | 2026-11-25 | The kd comparison at 1,000,000 points, queries from the data, leaf 20, seed 1, uniform and clustered, run on the PC by the binary of commit c071736 (2026-11-11). Host `khang-tran-pc` | The advantage of 2026-11-11 on the PC: the machine, not the code |
| `cmp new *` | 2 | 2026-11-25 | The same two runs by the current binary with `--pcl off`. Host `khang-tran-pc` | The advantage of 2026-11-11 on the PC: the machine, not the code |
| `profile uniform` | 1 | 2026-11-25 | `--mode profile`: counters per locate and nearest-neighbour query, tower32 and nanoflann (leaf 20), 1,000,000 uniform points, queries at stored points, seed 1, one run (two identical repeats, `...T00-27-20` and `...T00-27-22`, were deleted 2026-12-10). Host `khang-tran-pc`, pinned to CPU 2 | Why fewer misses did not make the quadtree faster |
| `profile clustered` | 1 | 2026-11-25 | The same command on the clustered set. Host `khang-tran-pc` | Why fewer misses did not make the quadtree faster |
