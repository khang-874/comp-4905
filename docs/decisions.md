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

## 2026-12-14  The report for submission is `paper/report.tex`; the IEEE version stays
**Decided:** `paper/report.tex` lays out the same `abstract.tex` and `sections.tex` in the format the SCS Honours
Project FAQ asks for (title page with university, course, title, name, supervisor and date; abstract; acknowledgements;
contents and lists of figures and tables on their own pages; numbered pages; 1.5 spacing; author-year references in
alphabetical order). `main.tex` (IEEE) is kept as it was. The related-work subsection (`related.tex`) is in the report
only, through a `\relatedwork` hook that is empty in `main.tex`, so the IEEE PDF is unchanged.
**Why:** the FAQ's format is what the report is read against; the owner wants to keep the IEEE version as well, and two
copies of the text would drift. Rejected: converting `main.tex` in place (loses the IEEE version), and a copy of
`sections.tex` per format.
**Evidence:** `make paper` (16 pages, as before) and `make paper-report` (50 pages, body 40) on 2026-12-14.
**Revisit if:** the supervisor asks for another format or for related work in the IEEE version too.

## 2026-12-11  Result files no report figure or table uses move to `results/archive/`
**Decided:** 324 of the 371 files of `results/` move (`git mv`, contents untouched) to `results/archive/`; 47 stay. A
file stays if and only if a figure or table of the report (`docs/report-draft.md`, `scripts/make_figures.py`) is drawn
from it; being named in the text is not enough. The archive stays indexed and checked (`Where` column of
`docs/results-index.md`, `scripts/check_results.py` reads both folders and fails if a file is in a folder its row does not allow), the table
scripts read both folders, and nothing is deleted or rerun.
**Why:** the web tabs listed 371 sets, most of them history of what was tried (it backs the report's "what did not
work" text, so it is kept); the owner compares runs by switching between sets and taking screenshots. The server lists
only the top level of `results/`, so the move hides the files from the tabs with no server change. Rejected: hiding by
a flag in the index (the listing would depend on parsing a doc), and deleting and rerunning (8 to 15 hours of machine
time, and reverted code cannot be rerun).
**Evidence:** `docs/superpowers/specs/2026-12-11-result-sets-cleanup-design.md` (the rule and the table of kept files);
`make check-docs`; `hw5_table.py`, `pcl_table.py` and `sweep5_table.py` print the same before and after the move.
fig:shortcut is drawn from the original `step2 kd ... data` files (2026-11-20), fig:kdratio from the shortcut-on `rerun
step2 kd ... data` files.

## 2026-12-10  Presets are listed from the subdirectories of the data directory too
**Decided:** `list_datasets` (`bench/dataset.cpp`) lists as `source "preset"` the stored-form `*.csv` directly in the data
directory and in each immediate subdirectory except `uploads/` (which stays `"upload"`). Names stay the bare file names;
presets are sorted by name, then path.
**Why:** the prepare scripts and `docker compose run --rm data` write `data/geonames/geonames-2m.csv` and
`data/nyctaxi/nyctaxi-2m.csv`, but only top-level files were listed, so the prepared sets never appeared as presets (and the
paper presets of the Compare variants tab could not find them). Moving the files up was rejected: the scripts and docs name
those paths.
**Evidence:** `ls data/` shows `geonames/`, `nyctaxi/` and no top-level csv; `test_dataset.cpp` covers the listing.

## 2026-12-09  `--mode app` asks a csv file for 3 * n rows, as `--mode kd` does
**Decided:** `run_app` (`bench/app_workload.cpp`) sets the point pool to `3 * n` for csv input too, not only for
generated distributions. This corrects the entry of 2026-11-23, which said `--mode app` was not affected.
**Why:** an application run stores n points and holds out the next n. Once `make_points` kept only the first n csv
rows (2026-11-23), every `--mode app --csv` run stopped with "need 2 * n distinct points", so `scripts/run_step3.sh`,
`run_step3b.sh` and `run_occ_rule.sh` could not run (found by the Docker work, 2026-12-08). The first 3 * n rows hold
the same first 2 * n distinct points that the earlier runs took from the whole file, so the runs use the same points
as before.
**Evidence:** `SMOKE=1 PIN=-1 scripts/run_step3.sh` completes. `sqt_bench --mode app --csv data/geonames/geonames-2m.csv
--n 100000 --variant tower32 --alloc arena --kd-leaf 20 --seed 1` gives, in all 30 rows, the same queries, results
per query and mismatch counts as `results/archive/khang-tran-pc-2026-11-22T16-29-51.json` (`geoapp geonames n=100000 seed
1`).

## 2026-12-08  The Quadtree and Octree tabs show the structure only: the build is fixed, the points come from a slider

**Decided:** the Quadtree tab's "1 Tree" has the points and the distribution only; the tree is always `tower32` on
arena memory with seed 1 (`FIXED_BUILD` in `state/store.ts`), and the node size is no longer shown. The Octree tab loses
its variant selector (always `tower32`) and no longer reports cache lines or node bytes. The points are a slider from 500
to 10,000 in steps of 500 in both tabs (`MAX_POINTS`, `POINTS_STEP`, `PointsSlider`); the Quadtree default is 5,000 (it was
20,000). The Memory tab keeps its number field (at most 1,000). The level labels give the internal nodes and the points of
the shown level separately (`levelCounts`), and the Octree picture shows only the points and the query's reads of the
shown skip level. The query position is one row of inputs (`Coordinates`) in the three tabs.
**Why:** the tree is the same in every variant and placement; only its memory layout differs
(checked 2026-12-08: 6,322 nodes in all three variants at 2,000 points, and 75 to 76 nodes read by the same query).
These tabs are for seeing the structure, so those fields only invited a search for a difference the picture does not
show; the cache numbers are in the Memory tab and the comparison tabs. A slider cannot give a size the picture cannot
draw. Without a seed field a tree of one size and distribution is always the same.
**Evidence:** judgement of the owner; `POST /api/tree3` for the three variants. The API is unchanged, so `sqt_bench` and
the other tabs still reach larger sizes and the other variants.
**Revisit if:** the structure tabs should show a layout again, or a second random tree of the same size is wanted.

## 2026-12-08  The Quadtree tab traces one operation at a time

**Decided:** the Quadtree tab's "Operations to trace" (an operation, how many, uniform or stored query points, a seed)
becomes "Query": one operation at a point (x, y), as in the Octree tab; "Run query" sends `POST /api/op` with `point`.
"Inspect one operation" becomes "The operation": what the operation does in words (`explain.ts`, from
`docs/paper-notes.md`), this run's numbers, and the step slider; the operation number is gone. The default is a nearest
neighbour at (0.4, 0.5). All seven operations stay available.
**Why:** the tab is for looking at the structure, and one operation can be followed on the picture, where 200 of them
at random points cannot. Batches of operations are what the Compare variants tab and `sqt_bench` are for.
**Evidence:** judgement of the owner. The API already took `point`; nothing on the server changed.

## 2026-12-08  The Quadtree tab's controls drop the cache model and the machine details

**Decided:** the Quadtree tab's left column no longer shows the machine line (CPU, host, cache sizes) or the "Cache
model" section (this machine or the ideal cache with B and M). The trace is still simulated, always with the machine
model, so the cells' miss colours and the cache level in "Inspect one operation" stay. The sections are renumbered
(1 Tree, 2 Operations, 3 Inspect). `CacheModelSection.tsx` is deleted.
**Why:** the Quadtree and Octree tabs are there to show the structure; the cache numbers belong to the Memory and
comparison tabs and added noise. The ideal-cache results in `docs/findings.md` come from `sqt_bench` and the comparison tabs, not from this panel, so nothing there depends on it.
**Evidence:** judgement of the owner. The simulation request (`simRequest`) is unchanged in the store, so the choice can
come back without touching the API.

## 2026-12-07  The Memory tab always colours by skip level; the "Colour by" choice is dropped

**Decided:** the Memory tab has no "Colour by" choice; cells are coloured by skip level only. The tower colouring and
`towerColor` are removed. The Load button sits on the same row as the other fields, and its hint moved into the note
under the form.
**Why:** skip level is the view the owner uses (entry of 2026-12-03); tower colouring was never the one in use, and the
"runs" and "share a line" figures in the header already say whether a cell's copies sit together.
**Evidence:** judgement of the owner. Replaces the "tower stays" part of the 2026-12-03 entry.

## 2026-12-03  The Memory tab colours by skip level by default; the plain colouring is dropped

**Decided:** the Memory tab's "Colour by" offers skip level (the default) and tower (cell). The plain one-colour mode
of 2026-11-26 is removed.
**Why:** in use, skip level is the most useful view: it shows where each level lives in memory, and the query's
outlined lines stay easy to follow on it, which was the reason for the plain default. Tower stays because it shows
tower32's idea directly (a cell's copies as one run of one colour, the "runs" and "share a line" figures in the header).
**Evidence:** judgement of the owner from a screenshot of the tab (200 uniform points, locate, baseline against tower32).
Replaces the "plain by default" part of the 2026-11-26 entry.

## 2026-12-01  tower32 and tombstone32 in their own files, as components of the compact32 class

**Decided:** `compact32_quadtree.hpp` keeps the compact32 layout (node format, `Mem`, walk, insert and erase, query
forwarders, `check_invariants`; 1,126 to 822 lines). What tower32 adds is in `tower32_quadtree.hpp` (401 lines):
`TowerOrder` (`relayout`, `bulk_build` in tower order; a friend of the tree) and `WholeCellShortcut<D>` (the Morton
arrays, the update overlay and `try_report` for a whole cell). What tombstone32 adds is in `tombstone32_quadtree.hpp`
(49 lines): `TombstoneState` (dead count, rebuild threshold and decision). The tree holds each component only when
its variant needs it (`[[no_unique_address]] std::conditional_t<..., Component, NoComponent>`). The one-bit erase and
the revive stay visible in compact32's `insert` / `erase` (`if constexpr (Tombstone)`), and the dead-mark bit stays
with `Ref`. No name or signature that bench, server or tests call changed. Plan:
`docs/superpowers/plans/2026-12-01-split-compact32.md`.
**Why:** the three variants were one 1,126-line class, so a reader could not see what tower32 and tombstone32 add;
the owner wants one file per variant idea. Rejected: out-of-line member definitions of `Compact32Impl` in the new
files, which splits the text but not the idea (the state would still live in the class, and every file would need the
whole class to read).
**Evidence:** after each of the three moves, 228 trace fingerprints match and `sqt_tests` passes; `make test` 8/8 and
110 frontend tests; the shortcut still answers (`--mode kd`, clustered 100,000 points, `mismatch 0/50` on every row;
side 0.1, eps 0.1, aspect 10: 866 ns on against 15,235 ns off). Speed on the PC after the split,
`scripts/compare_speed.sh main 5 2` (median ns, main against the branch): every row within -3.6 to +2.1 percent
except baseline range +5.8 (the open point of the entry below) and the faster tombstone32 range -7.7, tombstone32 nn
-5.1, tower32 range -4.2.

## 2026-12-01  One algorithm, five layouts: the search code is shared across the variants (branch experiment/shared-algorithms)

**What.** The paper's algorithms moved into `core/include/sqt/skip_algorithms.hpp` as function templates over a
layout (a tree's `Mem`, checked by the concepts `SkipLayout` / `SkipUpdatableLayout`): point location, box and ball
queries, the critical-square search, nearest neighbour, and the update helpers. The variants differ through named
compile-time hooks (leaf tag, how a child is read, dead mark, parent field or recorded walk, report of a whole cell).
`insert` and `erase` stay in each tree. Plan: `docs/superpowers/plans/2026-12-01-shared-algorithms.md`.
**Why.** The owner wanted the code to show what the report claims: the algorithm is the paper's and the same in every
variant; only the layout changes, and that is where the cache gain comes from. Before, `approx_range` and the
search were copied three times with only the handle type changed.
**Alternatives.** A CRTP base class (less work, but the algorithm reaches into the tree through `self()` and the
layout's interface stays implicit); sharing insert and erase too (fewer lines, but the tombstone's one-bit erase and
the parent-versus-walk difference would hide behind hooks). Both rejected for readability.
**Evidence.** A trace fingerprint test (228 cases, recorded before the refactor) matches after every phase, so no
traced access moved and the simulated results stand; ctest 8/8; the whole-cell shortcut still answers large boxes
(clustered 100,000 points, side 0.1: 3,970 ns on, 13,107 off). Tree files: 716 to 448, 834 to 565 and 1,367 to
1,126 lines; the shared header is about 545.
**Speed.** In the sandbox a first run had erase 6 to 9 percent slower in the compact32 family: the shared `leaf_of`
was no longer inlined into the erase loop, so it is marked `SQT_HOT_INLINE` (`[[gnu::always_inline]]`). On the PC
(`khang-tran-pc`, i5-10500, `performance` governor, nothing else running), `scripts/compare_speed.sh main 5 2`
(100,000 uniform points, five alternating rounds, CPU 2; medians, ns per operation, main against the branch):
- compact, compact32, tower32, tombstone32: every row within -3.2 to +2.3 percent, except tombstone32 range at
  -6.3 percent (faster). Nearest neighbour L1 misses did not rise on the PC (tower32 48.0 against 47.3); the sandbox
  rise was noise.
- baseline: slower on all five operations, with the same L1 misses: locate +8.7, erase +6.6, range +6.0, insert +4.8,
  nn +3.5 percent. Cause: the shared `descend` / `locate_all` were compiled as a separate function for the baseline
  (`perf`: 71 percent of locate samples), so a point query (both corners the same point) no longer folded into one
  quadrant computation per step as the old member did (instructions of a locate run 765 million on main, 1,004
  million on the branch). Fix: `SQT_HOT_INLINE` on `algo::descend`, `algo::locate_all` and the baseline's member
  `locate_all` and `leaf_of`. After it (5 alternating rounds): locate 335 against 340 ns (+2 percent), erase 442 against
  444 (+0.5); traced accesses unchanged (228 fingerprints).
- **Left:** baseline range is still about 6 percent slower (1,155 against 1,234 ns; instructions 1,597 against 1,689
  million). The recursive `report_all` is now out of line where the old member was inlined into `range_visit`. Tried
  and dropped, as they gained nothing measurable: always-inline on `grown_box` / `clip_box`, on the `SubtreeReport`
  functor, and passing the fixed arguments of `range_visit` as one struct (1,255 to 1,242 ns). The compact trees'
  range is not affected (tower32 range is 3 to 5 percent faster on the branch). The owner accepted it (2026-12-01):
  the baseline is the reference that speedups are measured against, so on the merged branch tower32's range speedup
  over the baseline looks about 6 percent larger than on main; say so wherever a range speedup is quoted.
- **Why baseline range is slower** (investigation 2026-12-01, `perf stat` and `perf record -e instructions:u` on
  `sqt_bench --mode hw --n 100000 --dist uniform --alloc arena --variant baseline --op range --queries 100000
  --repeats 3 --pin 2`, main fbfe5ba against branch f9da319): not the cache (L1d misses 96 against 94, LLC and dTLB
  equal) and not branch prediction (23.2 against 23.4 million misses), but about 6 percent more instructions (1,609
  against 1,707 million) and branches. Two mechanical causes, about 100 million instructions together: (1) on main GCC
  inlined the member `report_all` into `range_visit`; the shared `algo::report_all`, reached through the `SubtreeReport`
  hook, is a separate call, paid on nearly every whole cell (most hold one to four leaves); (2) the shared walk copies
  each leaf's point (`const Point<D> pt = m.point(c)`, `skip_algorithms.hpp`) where main read it in place. Removing both
  in an experiment brought the instructions back to 1,654 million but not the time (still about +8 percent), so the
  rest is code placement (alignment, instruction fetch) of the changed function structure, not work done; it was not
  isolated further. Neither change was kept: the copy fix alone gave about 1.5 percent, within noise.

## 2026-11-30  No van Emde Boas variant; the cache bound of tower32 is proved instead

**What.** A tree laid out in van Emde Boas order was proposed to reach O(log_B n). It is not built. Instead
`docs/cache-analysis.md` proves what the current tower layout achieves (a point location touches
O(log_4(n s / B)) blocks, tight for this layout, and never more than the O(log n) nodes it visits), proves that any
layout that keeps the skip levels apart (`dfs`, `veb`, `bfs` orders) costs Omega(log n) blocks whatever B is, and
gives the bound of a vEB order over the towers (it beats the trivial bound only for B of the order of 240 KB).
The report's section 4 (3.4 until 2026-12-03) carries the statements and proofs of tower32's bound; the van Emde Boas
parts (Theorem 4, Proposition 5 and the what-if table) were taken out of the report on 2026-12-03 and are a
future-work item there; they stay in `docs/findings.md` and `docs/cache-analysis.md`.
**Why.** The what-if runs (`--mode layout`) already show `veb` no better than `dfs`, and `tower-veb` 12 to 17 percent
better than `tower-dfs` only at B = 4,096, level or worse below (findings, "Van Emde Boas order: what-if at three
sizes"). A skip quadtree is a stack of O(log n) compressed quadtrees joined by `down`, so a search takes O(1) steps in
each of log n levels: the log n comes from the levels, not from the depth of one tree, and a vEB order inside a level
cannot touch it (Theorem 2). Over towers, the unit is `Theta(log n)` nodes, which is as big as a block.
**Evidence.** `docs/cache-analysis.md`; findings "Van Emde Boas order: what-if at three sizes" (n = 100,000,
1,000,000, 4,000,000).
**Not taken.** A real vEB-ordered tree (the what-if rewrites the baseline's trace), a weighted vEB order (would lower the
threshold; not worked out), a cache-oblivious B-tree on Morton order (O(log_B n) but not a skip quadtree).
**Revisit if.** Pages or huge pages (B of 2 MiB) become the block of interest, or a tower-aware layout gets a real
tree; or a reviewer finds an error in the proofs, which nobody but the builder has read.

## 2026-11-30  The kd comparison runs in 3D, natively

**What.** `run_kd` is a template in the dimension (`bench/kd_compare.cpp`): `sqt_bench --mode kd --dim 3`, `POST /api/kd`
with `dim: 3`, and a 3-column file (the dimension is the number of columns; `DatasetReport::dim`). nanoflann takes 3
coordinates; PCL's octree (`PclOctreeT<D>`, `bench/pcl_octree.cpp`) gets the real z instead of 0. A 3D file is never
projected to 2D and a 2D file is not lifted: `run_kd` and `/api/kd` refuse a mismatch.
**Why.** Projecting would make the data denser on the plane, so the comparison with PCL would not describe the data
(2026-11-29). In 3D PCL's octree is used as it was designed, where in 2D half of its child slots are empty.
**Caveats.** The tower32 quadtree has no whole-cell shortcut in 3D (`kScan` is `D == 2`: the Morton key is 64 bits, 3
axes of 32 bits need 96), so its large-box and large-ball times are those of the plain walk; the page says so. A 3D box
has a depth of the geometric mean of its width and height. Sweeps (`/api/sweep` with `kd`) stay 2D.
**Evidence.** `sqt_kd_dataset_tests` (3D file, 3D generated with PCL: quadtree, kd-tree and PCL agree on every checked
box and ball) and `sqt_dataset_tests`; `sqt_bench --mode kd --dim 3 --n 100000` agrees (mismatch 0 of 50) on all rows.
No findings yet: the first 3D numbers are still to be collected and read.
**Revisit if.** 3D comparisons matter to the report: then give the quadtree a 96-bit key shortcut, or say that it is absent.

## 2026-11-29  The kd comparison can run on the user's own 2D point file; uploads are kept on the server

**What.** The Compare with libraries tab takes a CSV file (uploaded through the page, or a preset already in `data/`) as
an alternative to generated distributions. The server validates it, converts it once to the stored form (duplicates
removed, fixed shuffle, one scale for both axes, `# sqt-grid` first line) and keeps it in `data/uploads/`. A run records
the file's name and sha256 in its config. Only 2D files are accepted; a file with 3 columns is refused. Nothing is
downloaded or crawled by the page or the server: public data is the user's to fetch and upload.

**Why.** The report's strongest results come from real data (GeoNames, taxi), and a reader should be able to repeat the
comparison on their own file. Keeping the file, rather than sending it with every run, lets a result name its data and
saves re-sending a large file for each size and leaf choice. Projecting 3D points onto a plane was rejected: it makes the
data denser than it is, so the comparison would not be fair. Uploads are always rescaled (a `# sqt-grid` line in an
upload is a comment): a file that fills a tiny part of the domain makes the fraction-of-domain boxes return every point,
and PCL took 655 s on such a set at 2,000,000 points (`docs/datasets.md`). Presets keep their own coordinates.

**Evidence.** Design and plan: `docs/superpowers/specs/2026-11-29-kd-tab-datasets-design.md` and
`docs/superpowers/plans/2026-11-29-kd-tab-datasets.md`; tests `sqt_dataset_tests` and `sqt_kd_dataset_tests`.

**Not taken.** Native 3D files (second pass: `run_kd`, the nanoflann and PCL wrappers and the result rows generalised to
`D`; the shortcut's Morton keys need 96 bits for three axes).

## 2026-11-26  The standalone memory map is dropped; the layout view is plain by default and capped at 1,000 points

**What.** The memory map (every block of the session tree, coloured by misses) and Address over time are removed, and
the tower-layout view takes the name and place of the Memory tab (`#layout` links open it). The tower-layout view paints every node one neutral colour; skip level and tower colours
are options for comparing (changed 2026-12-03: skip level is the default and the plain mode is gone). Its form takes at most 1,000 points (default 200).

**Why.** The map and the layout view both show where the nodes sit in memory, so there were two pictures of one thing,
and neither compared runs. Colouring by skip level made the layout busy. One cell is one cache line, so past about a
thousand points the cells are too small to tell apart.

**Evidence.** Judgement from using the tabs, not a measurement. Address over time was hard to read. Next planned
step: an access-pattern view that can keep one run and show it beside the current one.

## 2026-11-25  The per-query counter profile is a bench mode; the tree stays as it is

**What.** `sqt_bench --mode profile` (`bench/query_profile.cpp`) reports time, cycles, instructions, branch misses and
L1d, dTLB and last-level misses per query for locate and nearest neighbour, tower32 against nanoflann. The tree code is
not changed, and the level-0-only locate and the depth-first nearest neighbour that were tried in scratch copies are not
added to it.
**Why.** The report claims that the quadtree has fewer misses but more instructions, so it is no faster; a claim needs a
command and a file (AGENTS.md). Putting a level-0 locate into the tree would make it a plain compressed quadtree, which
is not the structure the project studies, and a tree change this late would mean re-running every figure. The scratch
experiments are reported as diagnostics (findings, "Why fewer misses did not make the quadtree faster") and the
adversarial case that could favour the skip levels is listed as future work.
**Evidence.** Findings, "Why fewer misses did not make the quadtree faster"; files `profile uniform` and
`profile clustered`.
**Not taken.** Using the level-0 locate or the depth-first search in `compact32_quadtree.hpp`; lowering the promotion
probability; a compressed-quadtree comparison tree (all listed as future work).

## 2026-11-24  The nanoflann copy is an upstream snapshot after 2.0.1, not the tagged release

**What.** `backend/third_party/nanoflann/nanoflann.hpp` is described as "2.0.1" everywhere; it is not byte-identical to the
`2.0.1` tag. It differs by a reordering of the fields of the internal node struct (hot fields first, a comment about
cache lines), which is also on upstream `master`. We did not edit it. The README and the findings now say so.
**Why it matters.** The comparison is about cache behaviour, and this snapshot already carries upstream's own cache-line
tuning, so it is a slightly stronger baseline than the tag. It was found when the user asked whether third-party code was
modified to run faster.
**Evidence.** Diff of the vendored file against `include/nanoflann.hpp` at tag `2.0.1` (25 lines, the field reorder) and
against `master` (the reorder is there). Seven PCL octree headers were compared with tag `pcl-1.14.1` and are identical.
**Open.** The exact upstream commit is not recorded; results were not re-run on the tagged release.

## 2026-11-24  The server caps its memory; the page may run PCL, to depth 16

**What.** `sqt_server` sets `RLIMIT_AS` at start (`--max-mem-gb N`, default 6, 0 = no cap) and answers `std::bad_alloc` with
status 507 and a message; `/api/kd` accepts `pcl_depth` 0 to 16 (the command line still allows 23). The kd runner on
the page gets a "PCL octree" switch and a depth choice, and the kd chart can draw the quadtree, PCL or both against the
kd-tree.
**Why.** The server had no cap, so a request that needed too much memory ended in the kernel's OOM killer, which kills
the whole server (the same failure as the taxi range rows of 2026-11-23). Measured peak resident memory of
`sqt_bench --mode kd` (tower32, nanoflann and PCL in one process): 2,000,000 points, automatic depth: 1.31 GB uniform and
1.30 GB clustered; 1,000,000 points at PCL depth 16: 1.90 GB, at depth 23: 3.21 GB (so 2,000,000 at depth 23 would pass
6 GB). Time at 2,000,000 points: 104 s uniform, 655 s clustered, during which the server answers nothing else (one mutex).
**Evidence.** A server started with `--max-mem-gb 1` answered a 2,000,000-point `/api/kd` with the 507 message and then
a 10,000-point one normally.
**Does not cover.** Simulated sweeps keep a whole trace in memory (AGENTS.md); the cap turns their overrun into an error
too, but their size was not re-measured here. Virtual address space is capped, not resident memory, so the cap is a bit
tighter than its number.

## 2026-11-24  PCL's octree joins the kd comparison, as vendored headers, on planar data

**Decided:** `--mode kd` also runs PCL 1.14.1's `OctreePointCloudSearch` (`--pcl on|off`, `--pcl-depth N`, default on,
auto depth about `--kd-leaf` points per leaf). The same queries, counts checked against nanoflann's.
**Why:** the question was how a widely used octree library compares. PCL has an octree and no
quadtree, so the 2D points go in with z = 0 (4 of 8 child slots used). PCL points are float32, so coordinates are
quantised to 24 bits (`x >> 8`, exact in a float) and a box or ball may include points up to 255 units outside it
(6e-8 of the domain); counts are compared with the kd-tree's and the differences are reported. PCL cannot remove one
point, so erase removes one index from its leaf and drops the voxel when empty (a small subclass exposes
`findLeafAtPoint`). Headers are vendored (`backend/third_party/pcl`, 500 files, 6.6 MB: PCL, Eigen, Boost pieces) so no
root or system package is needed, as for nanoflann; `pcl::console::print` is stubbed. Only `bench/pcl_octree.cpp`
includes PCL. The kd tab draws PCL as a second bar per row (its time over the kd-tree's).
**Evidence:** `tests/test_pcl_octree.cpp` (brute force: nn, box, ball, erase, insert); findings, "The skip quadtree
against PCL's octree"; files `pcl kd *`, `pcl depth *`.
**Revisit if:** the page should show PCL; or a PCL quadtree turns up.

## 2026-11-22  A second real point set: NYC taxi pickups, sampled by time window, same conversion
**Decided:** the second real set for `--mode app` is the 2014 NYC yellow-taxi pickup positions (NYC Open Data
`gkne-dk5s`), converted by `scripts/prepare_nyctaxi.py` the way GeoNames is: Web Mercator onto the 2^32 grid, hash-ordered
(sha256 of the row id, then splitmix64) so every prefix is a random sample, duplicate cells stored once, 2,000,000 distinct
points. The 165 M-row table is sampled by fetching, for each day of 2014, one 18-minute window whose position in the day
cycles (slot 29 d mod 80); that gives 2.06 M rows. Cleaning: coordinates equal to 0 and anything outside lon
[-74.30, -73.65] x lat [40.45, 40.95] are dropped (2.0%). The file holds exactly the 2,000,000 points that n = 1,000,000
needs (stored plus held out); nothing larger is supported without fetching more windows. `scripts/run_step3b.sh` runs the
same workloads as step 3 (n = 100,000 and 1,000,000, seeds 1 and 2, kd leaf 20) with labels `geoapp nyctaxi n=<n> seed <s>`.
The workload constants are unchanged: sizes are calibrated per set; the move radius stays at 0.02% of the domain (about
6 km here, 11% of the extent), so moves are coarser relative to this set than to GeoNames.
**Why:** it differs from GeoNames in character (one dense city, street-aligned, hot spots, a repeating set of places) and
is the application the project named (taxi pickups). NYC TLC's own files are Parquet, which the standard library cannot
read; Chicago's taxi table gives census-tract centroids, a few hundred distinct positions; the SODA API of the 2014 table
has real GPS positions as CSV with no authentication. A time-window sample was taken instead of the first rows, because
the table is not in time order (the first rows of its CSV export are from November), so the first rows are not a sample of the year; whole days would cluster in time
(weather, events). Hash by row id rather than by position so the order does not depend on how many windows were fetched
in what order. Left out: Overpass/OSM extracts (the nodes of a city are mostly street and building geometry, not events, and the API caps result size), Geofabrik `.pbf` (needs a protobuf reader).
**Evidence:** `docs/datasets.md` (provenance, licence, hashes), `scripts/prepare_nyctaxi.py`, `scripts/run_step3b.sh`;
no timing results yet (smoke test only).
**Revisit if:** the timing shows the 0.02% move radius is not comparable on a 55 km set (then make it a fraction of the
data extent, which changes the GeoNames rows too); or 2,000,000 points turn out too few.

## 2026-11-20  The whole-cell shortcut is a runtime switch, off means the arrays are never built
**Decided:** `set_shortcut(bool)` on compact32/tower32 (default on), `--shortcut on|off` in `sqt_bench` (`--mode kd`,
`walk`, `mixed`), `shortcut` in the `/api/kd` request and in the `kd` result section. Off, `bulk_build` and `rebuild()`
do not make the Morton-sorted arrays, so `report_all` always walks and the update overlay costs nothing.
**Why:** a runtime flag tested only where the arrays are already tested for emptiness adds no work to the default path;
a template parameter would have doubled the variants for one experiment. Not building the arrays (rather than building
and ignoring them) makes "off" the tree as it was before the shortcut, in time and in memory. A tree switched off after
its build drops the arrays at once; switched on, it needs a `rebuild()`.
**Simulated misses:** a traced tree never has the shortcut, so `--mode sim` already measures the walk, that is "off".
The script `scripts/run_step2.sh` therefore gets the on/off contrast from wall time and hardware counters
(`--mode kd`, `--mode walk`) and the simulated misses once. The kd-tree rows come with every kd run.
**Evidence:** `scripts/run_step2.sh`, tests `shortcut_switch_matches_brute`, `docs/plan.md` step 2.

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
**Decided:** do not build a fairer or more optimised kd-tree. Use nanoflann (version macro 2.0.1, unedited by us, but a post-tag upstream snapshot; decision 2026-11-24 on provenance) and tune its parameters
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

## 2026-11-20  Update split: new rows beside the old, per-call clock timing, overlay switch
**Decided:** `--mode kd` keeps the "update" rows (erase + insert pairs timed together) unchanged and adds a group
"update split" with `erase`, `insert` and `locate victims` rows for both trees. Erase and insert are timed call by call
(`steady_clock` around each, median of 3 fresh runs, the measured clock cost subtracted) in the same interleaved
erase/insert sequence as before, so the tree stays at about n points. Locate-only runs over the same victims in a tree
that has not been updated (our `contains`; for nanoflann a nearest search at distance 0, since `removePoint` by index
needs no search). `Compact32Impl::set_overlay(false)` / `--overlay off` / API `overlay` turn the sorted arrays and
update overlay off (takes effect at the next `bulk_build`); the flag is recorded in the `kd` and `mixed` sections.
**Why:** old result files and the Compare tab keep working; per-call timing is the only way to split an interleaved run
without changing the tree's size during the measurement.
**Revisit if:** the clock cost (about 20 ns) is not small against the nanoflann erase (about 50 ns at n = 2,000).

## 2026-11-20  Tombstone prototype (plan step 1.4) not written in this pass
**Decided:** no tombstone variant yet; decide after the split and the locate bound are measured.
**Why:** it is not cheap. A leaf is 8 bytes with no spare bit, so the dead mark needs a side bitmap or table; every
read path (`contains`, nn, range and ball, `count_all`/`report_all` including the sorted-array shortcut, the overlay)
and `nchild` bookkeeping must learn it; `check_invariants` needs a relaxed form; a new variant needs the full
checklist (tests with brute force, `validate`, `run_*` branches).


## 2026-11-20: `--overlay` and `--shortcut` are one switch

**What.** Steps 1 and 2 of the plan each added a switch for the tower32 tree's Morton-sorted arrays (`--overlay` for the
update overlay, `--shortcut` for the whole-cell shortcut). Both only decide whether `bulk_build` makes the arrays, so
the tree has one flag (`set_overlay` and `set_shortcut` are the same call) and the arrays are kept only if both
options are on. Both names stay in the CLI, the API and the result files.
**Why.** The two branches were written separately; one flag avoids two that can disagree.
**Evidence.** Both tests (`overlay_matches_brute` with the switch off, `shortcut_switch_matches_brute`) run against it.

## 2026-11-22: no tombstone variant yet

**What.** Step 1.4 of the plan (a tree that marks an erased leaf dead instead of unlinking it) was not built.
**Why.** The measured bound (findings, "Updates: which half is slow") puts the best case level with the kd-tree on a
pair of updates, before the tax on later queries; a tombstone needs a side bitmap (a leaf has 8 bytes and no spare bit)
and a change in every read path, `nchild` upkeep and a relaxed `check_invariants`.
**Evidence.** `step1 overlay *` result files. To be revisited if the supervisor wants it (plan, "Open points").

## 2026-11-22: browser tests with Playwright (`make e2e`)

**What.** `@playwright/test` is a dev dependency of `frontend`; `frontend/e2e/*.spec.ts` drive the real site against the real
backend (port 18080) in headless Chromium. `make e2e` runs them; `make test` does not.
**Why.** Step 4's drawing could only be compile-checked. A browser test checks that the canvases draw and the tooltip
works, and takes screenshots a reader can look at. It stays out of `make test` because it needs a downloaded browser
and the built server.
**Evidence.** Two passing tests; the layout comparison screenshots in `frontend/test-results/`. No pixel-diff baselines
yet (fonts differ between machines).

## 2026-11-22: nanoflann as shipped is the kd-tree of the comparison

**What.** The kd-tree in every comparison stays nanoflann as shipped (static `KDTreeSingleIndexAdaptor` for queries and
builds, the logarithmic-forest `KDTreeSingleIndexDynamicAdaptor` for updates), including the real-data application.
**Why.** It is the widely used implementation of a kd-tree, so a result against it is one a reader can reproduce and
trust; a hand-written kd-tree would be open to the objection that it was weakened or tuned.
**Evidence.** Answer to the plan's first open point, from the project owner, 2026-11-22. Leaf size 20 is used throughout
(`docs/findings.md`, "Tuning the kd-tree's leaf size").

## 2026-11-22: tombstone32 built; the dead mark lives in the reference to the leaf

**What.** `Tombstone32SkipQuadtree` (variant `tombstone32`) is the tower32 class with a template flag. `erase` locates the
level-0 leaf and sets bit 30 of the leaf's 32-bit reference in the parent's child slot; nothing is unlinked or freed. This
replaces "no tombstone variant yet" (above); the bound it was waiting for is in findings, "Updates: which half is slow".
**Why not a bitmap or a parallel array.** A leaf is 8 bytes with no spare bit, so the mark must be outside it. A bitmap
indexed by the leaf's pool position (or a byte array) is a separate memory object: every read of a leaf would also read the mark,
a second cache line per leaf visited, which is exactly the "tax on later queries" the variant should keep small. A reference
has 31 usable bits and pools stay far below 2^30 entries, so bit 30 is free; the parent's child slot is read anyway by every
path that reaches the leaf, and a dead leaf is skipped without reading the leaf at all (a query visits fewer lines than before,
not more). Erase becomes locate plus one 4-byte write to a line the locate has just read. Costs: the mark is in the parent, so
one leaf has one mark (only the level-0 copy is marked; the copies on higher levels are only navigated, never reported, so
they need none), and every place that turns a reference into a pool index masks bit 30 (`kIndex`; with the flag off it is the
old mask and the generated code is tower32's).
**Dead leaves stay in the structure.** Cells, `nchild`, the higher-level copies and the skip levels are untouched, so the
tree is exactly the tree before the erase plus a mark, `check_invariants` stays strict (leaves0 = live + dead, marks only on
level 0, `dead_count()` agrees), and insert of an erased point clears the mark (the point keeps its old height, which draws
no new random number). The cost is that a cell can hold only dead leaves and the tree does not shrink until a rebuild.
**Shortcut and overlay kept.** Disabling the sorted-array shortcut while dead leaves exist would have thrown away the
large-range-query win after one erase. The existing overlay already is a tombstone for the arrays (a sorted list of erased
array indices, subtracted from a whole-cell answer), and an erase goes through `note_erase` as before; once the overlay
overflows and drops the arrays, the walk skips dead leaves by the mark. Both paths are tested against brute force.
**Rebuild policy.** After an erase, if dead leaves are more than a fraction of all level-0 leaves (and at least `min_dead` =
16), the tree is rebuilt from its live points with `bulk_build` (untraced, fresh heights, inside the erase that crossed it, so
timing loops include it). Default 0.5, `never` for the curve (`--tomb-dead 0.5,0.25,0.1,never`). Reasoning, provisional until
`scripts/run_tombstone.sh` is timed: a rebuild costs about 220 ns per live point (findings, "Updates and the sorted points"), and
a threshold f needs f/(1-f) erases per live point to be reached, so a rebuild adds 220(1-f)/f ns to each erase: 660 ns at 0.25
(more than the 480 to 980 ns an erase costs now), 220 at 0.5, 73 at 0.75. 0.5 bounds memory and the walked leaves at twice the
live count at a rebuild cost that is under half an erase; lower thresholds only pay if the tax on queries is large.
**Not done.** The Explore tab does not show tombstone32 (the dump has no dead flag in the browser types); `check_invariants` does
not verify that a dead leaf is unreachable by the queries (the brute-force tests do).
**Evidence.** `tombstone_matches_brute` and the `tombstone32` loop in `backend/tests/test_skip_quadtree.cpp` (D = 2 and 3, all
distributions, thresholds never / 0.5 / 0.1 / 0.08, overlay on and off, built by `bulk_build` and by inserts; mutating
`count_all` to ignore the mark makes them fail).

## 2026-11-22: tombstone rows are opt-in (`--variant tombstone32`) and added beside the old rows

**Decided.** `--mode kd` and `--mode mixed` add the tombstone rows only when the variant is `tombstone32`, as new rows
(`structure` "sqt tombstone" in `kd`; `structure` "tombstone32" and `dead_threshold` in `mixed`) after the existing ones, which
do not change. Their `kd` rows are compared with tower32 on the same victims and fresh points. `mixed` runs n pairs (at most
200,000, at least 50 rounds) so the dead leaves can reach any threshold, and adds the query time of the last tenth of the rounds.
**Why.** Old result files and the frontend keep their meaning; a plain `--mode kd` run costs what it did. The first
threshold of a run is the one the kd tab shows as "tombstone variant" next to the quadtree and kd bars; the mixed chart draws a
line per threshold.

## 2026-11-22: the whole-cell shortcut counts occupied cells, not the domain

**What.** `report_all` (tower32, `compact32_quadtree.hpp`) answers a cell from the Morton-sorted arrays when the occupied
cells of its level average at least `kScanMin` (8) points (`scan_occ_`, made by `bulk_build`). Before, it answered when
the cell "would hold at least 8 points if the points were spread evenly over the domain".
**Why.** On the NYC taxi pickups the shortcut never fired (0 percent of a window's points were answered from the arrays,
against 94 percent that could be), so the quadtree's large-window win disappeared (0.96 against 0.33 on GeoNames). The
data was valid; the rule assumed an even spread. A first fix, the same rule measured over the smallest cell holding all
the points, changed nothing. The new rule follows clusters and has no scale: stretching the taxi set over the whole grid
now gives the same time (41,577 against 41,159 ns). For uniform points it is the old rule (uniform times unchanged).
**Evidence.** `docs/findings.md`, "Why the taxi windows did not win"; files `occ-rule *`. `make test` passes, with a new
`corner_set_matches_brute` (a dense core in a corner and strays, sizes 1 to 4,000, shortcut on and off). Consequence:
timings on non-uniform sets from before this change are conservative for large boxes and windows; simulated misses are
unaffected. The threshold (8) was not tuned.
**Alternatives not taken.** Always use the arrays above some level (a tiny cell would then cost two binary searches for
a handful of points: 20 percent slower on uniform boxes, `Reporting a whole cell`); store point counts in the nodes (a
larger node, and the point of the compact layouts is the node size).

## 2026-11-23: csv input takes the first n points; sim runs are memory-capped

**What.** `make_points` (bench/experiment.hpp) now keeps the first `n` points of a csv file (it ignored `--n` and
loaded the whole file). `scripts/run_step5_hw.sh` runs each command under `ulimit -v` and gives the taxi set a box of
side 1e-6 instead of 0.001.
**Why.** The first hardware run (`hw5`) died when the kernel ran out of memory on the taxi range rows: the box of
side 0.001 holds nearly the whole city, so the simulated trace of 20,000 queries needed tens of GB. Looking into it
also showed that `--n` had no effect for csv input, so the four `hw5 geonames` files labelled n=100000 and n=1000000
all hold 2,000,000 points.
**Evidence.** `sqt_bench --mode sim --csv data/nyctaxi/nyctaxi-2m.csv --op range --sim-queries 20`: box 0.001 gives
932,915 misses per query and 3.7 GB; box 1e-6 gives 173 and 0.6 GB. Taxi locate at `--n 100000` and `--n 1000000`
printed the same misses before the fix. The prefix is a random subset because `prepare_geonames.py` and
`prepare_nyctaxi.py` write a fixed shuffle (`docs/datasets.md`). The four mislabelled files stay in `results/` (result
files are not edited); `docs/results-index.md` says what they hold. Other csv runs (`--mode app`) set their own n
and are not affected. (Wrong: `--mode app --csv` failed from then on; fixed 2026-12-09, see that entry.)

## 2026-11-22: 3D is wired for simulation, sweeps and a stateless tree view only

**What.** `sqt_bench --dim 3` runs the `sim` and `breakdown` modes in 3D (`RunConfig::dim`, absent from files when 2);
`POST /api/sweep` takes `dim` (simulated runs only: no hardware, kd or churn); `POST /api/tree3` builds a small 3D tree
and one query per request with no session; the Explore tab has a 3D tree view and the sweep form a dimension choice.
The hardware counters, kd comparison, applications, relayout and churn modes, and the Explore session (trace, cache
simulation, memory map) stay 2D, and a 3D request to them is refused.
**Why.** The tree code is already generic in the dimension and the tests run it in 3D, so the simulated miss counts
cost one template parameter; that answers "does the layout gain survive 3D" (it does not beyond the compaction,
findings "Step 5"). The Explore session, the kd-tree comparison and the counters assume two coordinates in many
places; making them generic would be most of the work for views that are not needed to answer the question. A
stateless endpoint leaves the 2D flow untouched.
**Evidence.** `docs/findings.md`, "Step 5"; the 2D simulated output is the same as before the change to within the
simulator's 4 percent run-to-run noise (checked against a build of the commit before it); `make test` and `make e2e`.
**Not taken.** A 3D Explore session; 3D in the hardware modes (the machine has no counters yet anyway).


## 2026-12-08: the Quadtree tab shows an operation as filled cells, with no build replay

**What.** The selected operation is drawn as the cells it has read up to the Step slider, filled in the path colour,
and the cell of the current step is outlined more strongly; the polyline through the visited cells is gone. The
controls under the picture (play, step, build-progress slider, replay speed, point size, path toggle) and the animated
level-by-level build replay are removed; the tab opens on level 0, and dragging Step to a node on another skip level
switches the picture to that level. The query point and range box stay.
**Why.** The line was busy and hard to follow, and the Octree tab already shows what a query reads as coloured cells;
the two tabs now read the same way. The build replay showed how the tree is built, not what an operation does, which is
what the tab is for.
**Evidence.** `make test` (frontend types, lint, unit tests); no backend or trace change.
**Not taken.** Highlighting only the current cell (loses the sense of the whole path).

## 2026-12-08: Docker packaging, with hardware counters on the bench service only

**What.** `Dockerfile`, `docker-compose.yml` and `docs/docker.md`: one image, three services. `site` serves the site on
127.0.0.1 (`SQT_PORT` to move it); `bench` runs `sqt_bench` or any `scripts/*.sh` under a soft `ulimit -v` of 8 GB
(`scripts/docker_bench.sh`, `MEM_KB`) and is the only service with `CAP_PERFMON`; `data` fetches and converts GeoNames
and the taxi sample and checks their sha256 against `docs/datasets.md` (`scripts/docker_data.sh`). `results/` and
`data/` are bind-mounted; the container user takes the host ids (`SQT_UID`/`SQT_GID`). `scripts/docker_check.sh`
reruns a result file's simulated runs in the image and compares the ideal-cache misses exactly (`scripts/sim_check.py`).
The image is built locally from a clone; nothing is pushed to a registry.
**Why.** The supervisor and reviewers should open the site, rerun every benchmark (simulated and counters) and make the
real data sets with one command each, with numbers that are fair to compare with the owner's. Choices inside that:
- The base is `ubuntu:26.04` pinned by digest, the owner's distribution, so the compiler (g++ 15.2) and flags
  (`-O2 -g -std=c++20`, no `-march=native`) are the same as `make build` on the owner's machine (checked in the build
  commands of both).
- The final image keeps the C++ toolchain (1.5 GB on disk) because every `scripts/run_*.sh` starts with `make build`;
  in the image that is a no-op, so the scripts run unchanged. `ctest` (trace fingerprints included) runs in the build,
  so an image whose trees read differently does not build.
- `PERFMON` alone is enough for `perf_event_open` under Docker's default seccomp profile, so `seccomp=unconfined` is
  not used. The counters count user space only, so `perf_event_paranoid <= 2` on the host suffices.
- The check compares only the ideal-cache models: the machine model's L2 misses change between identical runs on one
  host (findings, "Docker image: same simulated misses; the machine model's noise is ASLR"); `malloc` runs depend on the
  C library and are skipped, as are csv runs (no data in the image).
- `init: true`: without an init, `sqt_bench` is PID 1, which ignores Ctrl-C and turns an uncaught `std::bad_alloc`
  into a SIGSEGV (exit 139) instead of an abort (134).
**Evidence.** Counters in the container against the host, uniform, arena, locate, n = 100,000, 50,000 queries, 3
repeats: L1d misses per operation 18.7 / 18.6 (tower32) and 36.6 / 32.0 (baseline); without the capability every
counter is `null` with "perf_event_open: Operation not permitted" and the run exits 0. `docker compose run --rm bench
scripts/docker_check.sh results/khang-tran-pc-2026-11-22T23-41-12.json`: 16 identical, 0 different (four layouts,
four operations); `scripts/docker_check.sh` (host build against the image): 8 identical. The image rebuilds
`geonames-2m.csv` from the zip, offline, with the documented sha256 and size.
**Not taken.** A slim runtime without the toolchain (the scripts would need a "skip build" switch each);
`seccomp=unconfined`; publishing the image; a check that needs a host build (a reviewer has only Docker).

## 2026-12-10: every figure of the paper is rerun from the app by a preset in the tab that owns it

**What.** Each data figure and the machines table of the paper gets a "Reproduce a figure" preset in the tab where that
kind of result lives (Compare with libraries now; Compare variants and two new server modes next). A preset fills the
run form with the settings of the result files behind the figure, names the run `paper <figure>`, and after the run
the tab shows it arranged as the figure (ticked queries, sizes, distributions; time or a counter; mean or median over
seeds), down to the figure's exact cases, the order of its bars and its grouping, one preset per panel (fig:pcl has
four; the app reproduces their numbers from the committed `pcl kd data` files exactly). The "Paper settings (quick)" button of the kd runner is gone: a check at other sizes is not a check of the
paper. In the kd view, runs that differ in the whole-cell shortcut are separate series, never averaged; the median
over seeds is used only for fig:updates (a), as the paper does; the shortcut preset runs without PCL (not in the
figure; 6 times the time at 1,000,000 clustered points). Preset runs stay in the page and are not saved to `results/`.
Simulated figures must match the paper exactly at its printed precision (0.01 allowed on L2, which the paper does
not show) on a machine with the laptop's caches, and in shape elsewhere (see the next entry); timing and counter
figures must match in shape and ratios.
**Why.** The figures are drawn from numbers copied by hand into `docs/findings.md`; the owner wants a second,
independent check that reruns them. A separate "Paper" tab was rejected: it would duplicate the interactive charts.
Redrawing from the committed files only was rejected: it cannot catch a stale file or changed code.
**Evidence.** `docs/superpowers/specs/2026-12-10-paper-figure-presets-design.md`; plan
`docs/superpowers/plans/2026-12-10-paper-presets-part1-libraries.md`; presets and their pinned settings in
`frontend/src/features/compare/paperPresets.ts` and its test. Simulated reruns on the laptop, 2026-12-10, gave the
paper's L1 / last-level misses for baseline and tower32 at 100,000 and 1,000,000 points every time.
**Not taken.** Showing the paper's own numbers next to the rerun (the owner compares by reading).

## 2026-12-10: simulated figures are simulated on the caches of the machine that reruns them

**What.** The presets for fig:simulated and fig:perlevel use the "machine" cache model of the computer that runs the
server, as every sweep does. No fixed "laptop (paper)" model is added to `/api/sweep`.
**Why.** The paper's simulated figures used the laptop's caches (L1 48 KiB 12-way, L2 512 KiB 8-way, L3 4 MiB 16-way,
64-byte lines). A reader on another machine (the PC: L1 32 KiB 8-way, L2 256 KiB 4-way, L3 12 MiB) then gets other
miss counts with the same shape, and that difference is worth showing and explaining in the report rather than hiding.
Each result file records the caches it simulated (`machine.caches`), so every rerun says which model it used.
**Evidence.** On the laptop, `sqt_bench --mode sim --alloc arena --variant baseline,tower32 --op locate --dist uniform
--seed 1` gave the paper's L1 / last-level misses at 100,000 and 1,000,000 points on every rerun (L2 moved by 0.01).
**Not taken.** A fixed "laptop (paper)" hierarchy sent by the presets, which would give the paper's numbers on any
machine.
**Revisit if:** the report needs the paper's exact simulated numbers from a reader's machine.

## 2026-12-10: three new views in Compare variants for the paper's variant figures

**What.** Compare variants gains "At each size, as bars" (fig:simulated), "One operation: nodes read and blocks
touched" (fig:perlevel (a)), "Against the baseline, percent less" (fig:hardware), and the per-skip-level breakdown can
be drawn as one line per variant (fig:perlevel (b)). The numbers come from `frontend/src/features/compare/figures.ts`.
Each view reads only locate runs of the shown result sets; the means are over seeds; "last level" is the last level of
each run's own machine model. In "percent less", a value that is missing or null in any run on either side is n/a,
drawn as no bar and named in a note, never 0 and never 100. The breakdown's misses are read as stored: the server
already divides them by the counted operations (`bench/experiment.cpp`, `per_op`), so the plan's "divide by
`breakdown.ops`" was dropped. A preset run shows only its own result set and selects its view with the figure's
parameters; a view picked by hand offers what the shown data has.
**Why.** The existing views (lines over n, one size's table, breakdown bars) cannot draw these figures as the paper
does, and a figure must not mix result sets (spec, "What counts as a match").
**Evidence.** `figures.test.ts`: hand-made breakdowns give baseline 36.4 nodes / 36.4 blocks and tower32 27.8 / 18.5.
The `perlevel` preset's request on the PC (i5-10500, L1 32 KiB 8-way), 2026-12-10: nodes 36.4 / 27.8 and blocks
36.4 / 18.5 per locate, exactly the paper's; 82.2 accesses per locate as in findings; L1 misses 22.14 (baseline) and
9.83 (tower32) against the paper's 20.75 and 9.10, the difference expected from the PC's smaller L1 (previous entry).
**Not taken.** Separate tabs or charts only for presets (the views work on any loaded sweep).
