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

## 2026-11-20  The tower layout view loads two trees itself and then restores the Explore tree
**Decided:** `/api/build` accepts `baseline`, `compact32` and `tower32` (not `compact`). The tower-layout view (Layers
button in the Explore toolbar) builds the baseline and the chosen variant one after the other from its own form
(`state/layoutCompare.ts`), keeps both trees, traces and simulations, and then rebuilds the Explore tab's tree. It draws
one cell per cache line, with the nodes of the line as stripes; colour is the skip level (a green ramp) or the tower
(categorical, neighbours differ). The lines of the query are outlined in reading order, orange for a first-level miss.
The tree dump gets a per-node `size` and `leaf_bytes`; `tree_dump.hpp` is shared and tested.
**Why:** the server holds one tree, and a side-by-side picture needs two. Giving the server two sessions was more change
in `server/main.cpp` than the view is worth now; rebuilding the Explore tree after a comparison keeps the server's trace
and the page's in step. "Towers as runs of equal colour" and "coloured by skip level" are different pictures (copies of
one cell have different levels), so both colourings are offered. The view is limited to 20,000 points: at one pixel per
line a larger tree is not readable anyway.
**Evidence:** commits on branch `step4-tower-view`; `docs/plan.md` step 4. Distinct lines read by a cold query equal the
simulator's first-level misses for baseline (arena, malloc), compact32 and tower32 on locate, nn and range.
**Revisit if:** a second consumer needs two trees at once (then add sessions to the server).

## 2026-11-20  The server builds Explore trees with its own copy of the build recipe
**Decided:** `server/main.cpp` inserts the points and calls `relayout()` for tower32 itself (`build_tree`), as
`build` in `bench/experiment.cpp` does, instead of exporting that function.
**Why:** it is four lines and exporting it changes `experiment.cpp`, which other work touches; the recipe is the same
(inserts, then one relayout), so line counts match the sweeps' trees for the same seed.
**Revisit if:** the recipe grows (for example `bulk_build`); then share it.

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
