# Decisions

One entry per decision that shapes the project, newest first. Findings (numbers and what they mean) go in
`docs/findings.md`; this file says what was decided, why, and where to look. Write an entry when you choose between
alternatives, drop an approach, fix the scope of a comparison, or change how something is measured. Keep it to a few
lines; link to commits (`git log --oneline`), result labels (`docs/results-index.md`) and findings sections.

Entry template:

```
## YYYY-MM-DD  Short title
**Decided:** what we will do, or not do.
**Why:** the reason, including what was considered and rejected.
**Evidence:** commits, result labels, findings sections.
**Revisit if:** what would change the decision (optional).
```

Decisions live here and not only in an assistant's memory, because memory belongs to one machine and one user and
the repository travels to the PC server and to the supervisor.

## 2026-11-20  Real data: GeoNames, Web Mercator, duplicates stored once, application workloads in `--mode app`
**Decided:** step 3 of `docs/plan.md` uses the GeoNames all-countries dump (13.5M places), projected with Web Mercator
onto the 2^32 grid, shuffled by a hash of the geonameid and cut to 2,000,000 distinct points (`scripts/prepare_geonames.py`);
`--n` takes the first n as stored points and the next n as held-out query points. A cell that two places share is stored
once, because the skip quadtree stores a set (nanoflann would store both; keeping the first of each cell makes the two
trees hold the same points, as `--mode kd` does for generated points). 2% of the rows are dropped this way before the cut.
The grid file starts with `# sqt-grid 4294967296` so the loader does not rescale the bounding box. The workloads are one
new shared mode, `sqt_bench --mode app` (`run_app` in `backend/bench/app_workload.cpp`), not an extension of `--mode kd`,
which stays untouched: eps-neighbourhoods and nearest neighbour of held-out points for the kd-tree's side; map windows
(about 100 / 1000 / 10,000 points), 32 x 32 heat maps and moving points (erase + insert within 0.02% of the domain) for
ours. Window and radius sizes are calibrated per data set to a result-count target, not set as fixed fractions, because
the same fraction returns 10 points in the ocean and 100,000 in Europe. After the moves the window is timed against a
kd-tree rebuilt from the live points, since nanoflann's forest has no box query.
**Why:** Mercator makes a map window a square window of the grid and fits the "map viewport" story; equirectangular or
bounding-box rescaling would distort it. Considered and left out: `cities500` (too small for 1M points), a full DBSCAN
(the quadtree has no k-nearest-neighbour query and result indices differ between the trees), OSM extracts (heavier to
get and convert, same character of data).
**Evidence:** `docs/datasets.md` (provenance, licence, hashes), `scripts/run_step3.sh`; no results yet.
**Revisit if:** the supervisor wants a taxi-pickup set or a 3D point cloud; or the heat-map comparison is judged unfair
(sqt counts without listing, kd lists).

## 2026-11-20  Decisions and findings are recorded in the repository
**Decided:** `docs/decisions.md` holds decisions, `docs/results-index.md` lists every family of result files with the
findings section that reads it, and `make check-docs` (part of `make test`) fails when a result file is in neither.
The rule is in `AGENTS.md`.
**Why:** results and choices were being cited from memory of a long session. A new session, a second machine or a
reader needs to find out why something was done and which data supports it.
**Evidence:** `docs/results-index.md`, `scripts/check_results.py`.

## 2026-11-13  More distributions, parameters fixed once, query modes unchanged
**Decided:** at the supervisor's request, add `gaussian`, `exponential`, `grid`, `ring` and `zipf` and repeat the kd
comparison at 100,000 and 1,000,000 points (leaf size 20, 2 seeds). The parameters of each (sd 0.1, mean 0.1, 32
clusters, radius 0.4) were chosen once and not varied. Queries keep the two modes (at stored points, at random points).
**Why:** the earlier four distributions could be special cases. Keeping the query modes fixed changes one thing at a
time. A separate query distribution (for example a Gaussian query on uniform data) was considered and left out.
**Evidence:** commits f352a5f, e7b2a69; labels `kddist *`; findings "Five more point distributions against the kd-tree".

## 2026-11-11  The quadtree in the kd comparison is tower32 built with `bulk_build`
**Decided:** the kd comparison measures tower32 built in one pass, with exact answers (eps 0), against nanoflann.
Update rows use the logarithmic forest (nanoflann's dynamic adaptor); the incremental adaptor is slower and would
flatter us.
**Why:** that is the best layout and the cheapest way to build it; comparing against the weakest kd-tree variant
would overstate the result (commit a456841).
**Evidence:** findings "Against a kd-tree (nanoflann), 100,000 points".

## 2026-11-11  Drop the branch-free boundary walk
**Decided:** keep the boundary walk with branches. The branch-free version stays out of the code.
**Why:** it cut mispredicted branches by a third to a half (12 to 8 per query on uniform, 6.3 to 3.4 on clustered)
but not the time; interleaved A/B runs were within noise. The cost of small queries is the descent to the query.
**Evidence:** commit ba1ca39; labels `kdfast *` (kept as evidence, skipped by the interface); findings "Small queries:
a branch-free boundary walk did not help".
**Revisit if:** the descent is made cheaper and branches become the largest remaining cost.

## 2026-11-11  Keep the sorted points valid through updates, up to n/64 of them
**Decided:** `bulk_build` keeps Morton-sorted points; updates are held in a small overlay (erased positions, inserted
points) until there are more than max(256, n/64) of them, then the arrays are dropped until the next rebuild.
**Why:** dropping them at the first update made a tree that is updated lose the whole-cell shortcut. The overlay costs
16 more bytes per point. A rebuild costs about as much as the build (22 ms at 100,000 points), so it pays only if
each query between rebuilds saves a few hundred microseconds.
**Evidence:** commit c071736; labels `mixed`; findings "Updates and the sorted points".

## 2026-11-11  Tune the kd-tree's leaf size, report both 10 and 20
**Decided:** the kd-tree's leaf size is a parameter (`--kd-leaf`). Headline ratios use 20; the 1,000,000-point
comparison is run at 10 and 20.
**Why:** nanoflann's default (10) is not the best for queries at stored points; leaf 20 to 40 made them 25% to 40%
faster. Tuning a parameter is allowed; changing the structure is not (next entry).
**Evidence:** commit 8983fa8; labels `kdleaf *`, `kd1m *`; findings "Tuning the kd-tree's leaf size".

## 2026-11-11  The kd baseline is nanoflann as shipped
**Decided:** do not build a fairer or more optimised kd-tree. Use nanoflann 2.0.1 unchanged and tune its parameters
only. State this wherever a kd-tree result is quoted.
**Why:** an optimised kd-tree (points stored in tree order, a wholly-inside shortcut) is a separate project, and the
comparison is meant to show what a widely used library does. The large-range-query win is therefore a statement about
nanoflann's search, not about kd-trees in general.
**Evidence:** commit c825f58; findings "Against a kd-tree (nanoflann), 100,000 points" (scope).
**Revisit if:** the supervisor asks for the kd-tree to get the same shortcut, or the shortcut is shown to explain the
whole range-query win (see `docs/plan.md`, step 2).

## 2026-11-11  The kd comparison has its own tab, and a result set is a label without its seed
**Decided:** the kd comparison is not part of sweeps. The tab groups files whose labels differ only in the seed into
one set, averages the seeds inside a set, and never mixes sets. One press of "Run comparison" makes one set.
**Why:** files from older code or other settings must not be averaged with newer ones.
**Evidence:** commits 2247202, 5a45fd7; `frontend/src/features/compare/kd.ts`.
