# Plan

Rewritten 2026-11-30, brought up to date 2026-12-11. The plan of 2026-11-20 (steps 0 to 5) is finished except for what is listed under "Open"; the
original text is in git history (`git log -- docs/plan.md`). Findings stay in `docs/findings.md`, decisions in
`docs/decisions.md`, the results in the report draft (`docs/report-draft.md`).

## Done (where to read it)

| Step of the 2026-11-20 plan | Result | Read |
|---|---|---|
| 1. Why updates are slower; would a tombstone help | erase is the slow half; `tombstone32` built and measured | findings "Updates: which half is slow", "The tombstone variant" |
| 2. Separate the shortcut from the cache effect | the large-window win is the whole-cell shortcut; `--shortcut off` | findings "Separating the whole-cell shortcut from the layout", `docs/shortcut.md` |
| 3. A real application | GeoNames and NYC taxi, `--mode app`; the occupied-cell rule | findings "A real point set: GeoNames", "A second real point set: NYC taxi pickups", "Why the taxi windows did not win" |
| 4. Showing the tower layout | the Memory tab (`features/explore/layout/`), checked by `make e2e` | `docs/architecture.md`, decisions 2026-11-20, 2026-11-26 |
| 5. Sweeps on five distributions, 3D, hardware counters | simulated sweeps in 2D and 3D, counters on four layouts | findings "Step 5: miss sweeps on five distributions, and 3D", "Step 5, hardware" |
| Extra: PCL's octree in the kd comparison | `--mode kd` with `--pcl on`, the Compare with libraries tab | findings "The skip quadtree against PCL's octree" |
| Extra: the kd comparison on your own file, and in 3D | uploads, a 3-column file, generated 3D points; no whole-cell shortcut in 3D | decisions 2026-11-29 and 2026-11-30, `docs/datasets.md` |
| Extra: a proved cache bound, and a van Emde Boas order tried | tower32 is O(log(n/B)) blocks, not O(log_B n); a vEB order is not built | `docs/cache-analysis.md`, findings "Van Emde Boas order: what-if at three sizes", decisions 2026-11-30 |
| Extra: Docker packaging | site, benchmarks (simulated and counters) and data sets with one command each; the image reproduces the ideal-cache misses exactly | `docs/docker.md`, decisions 2026-12-08, findings "Docker image: same simulated misses; the machine model's noise is ASLR" |
| Extra: the Octree tab | a small 3D tower32 tree, one skip level at a time, with a query's reads (`POST /api/tree3`) | decisions 2026-12-08, `docs/report-draft.md` (the Octree tab) |
| Old step 0: does a laptop result reproduce on the PC? | no, and the machine is the cause: the code of 2026-11-11 run on the PC gives the PC's numbers | findings "The advantage of 2026-11-11 on the PC: the machine, not the code" |
| Extra: result-set clean-up | files no report figure or table is drawn from moved to `results/archive/` (47 kept, 324 archived); Compare variants shows one result set at a time, seeds averaged | decisions 2026-12-11, `docs/superpowers/specs/2026-12-11-result-sets-cleanup-design.md` |
| Extra: paper figures rerun from the app, part 1 | a "Reproduce a figure" preset per kd-comparison figure and the machines table; tick boxes for queries, sizes, distributions | decisions 2026-12-10, `docs/superpowers/specs/2026-12-10-paper-figure-presets-design.md` |
| Extra: paper figures rerun from the app, part 2 | a "Reproduce a figure" preset in Compare variants for fig:simulated, fig:perlevel and fig:hardware, simulated on the caches of the machine that runs the server; `/api/sweep` takes a `dataset`; three new views | decisions 2026-12-10, `docs/superpowers/specs/2026-12-10-paper-figure-presets-design.md` |

## Open

0. **Now: Compare variants draws its metric views as the libraries tab does** (grouped bars, log axis pinned on the
   left, columns that scroll sideways), because every set it lists holds one size and the line against n squashes to
   one point. Not designed yet: share the libraries tab's chart, or copy it.
1. **The report.** `docs/report-draft.md` is an export of the Claude Docs draft; the Doc is the master. The items
   marked `[YOU]` and `[CHECK]` were taken out of it on 2026-12-03 and are kept in `docs/report-notes.md`; they are
   still open: the proofs of section 4 have been read by nobody else, the taxi licence wording and the Foresight
   citation are unchecked.
2. **3D numbers of the kd comparison are not collected.** The tab and `sqt_bench --mode kd --dim 3` run it; no result
   files or findings exist yet. A run needs a row in `docs/results-index.md` and a section in findings.
3. **Unexplained:** the L1 gap between simulated and measured misses (1.3 to 2.4 times) and the hardware erase time at
   100,000 points (findings, "Step 5, hardware").
4. **Two early questions** (`docs/open-questions.md`, 1 and 2): whether the skip levels pay for the start of a range
   query on a 2^32 grid (section 6.4 of the report suggests not, on uniform data), and whether a range query's answer
   depends on the seed (it should not).
5. **Paper figures, part 3** (spec `docs/superpowers/specs/2026-12-10-paper-figure-presets-design.md`): server modes
   `app` and `profile` for fig:kdqueries and fig:profile. Part 2 (fig:simulated, fig:perlevel, fig:hardware in Compare
   variants) is done; still to do from it: run the `perlevel` and `simulated` presets on the laptop (the paper's caches)
   and check they give the paper's numbers exactly (baseline 20.75 and tower32 9.10 L1 misses per locate); on the PC
   nodes and blocks already match (decisions 2026-12-10, "three new views").
   Coverage checked 2026-12-11: every data figure and table of the report has a preset except fig:kdqueries and the
   GeoNames ratio table (mode `app`), fig:profile and the per-query counter table (mode `profile`), which are this
   part, and the table "Where our instructions go" (section 6), which came from scratch variants of the search that
   were never saved and cannot be rerun from the app.
   Next feature, noted 2026-12-11: run the GeoNames figure (application workloads, files `occ-rule new geonames
   shortcut on n=1000000 *`) and the profile table (`profile *`) from the Compare with libraries tab. Its data step
   offers only "My data sets" today, which lists GeoNames and taxi only once they are fetched into `data/`
   (`docker compose run --rm data`, `docs/datasets.md`); on a fresh clone the list is empty. The idea: offer the
   prepared real data sets (GeoNames, NYC taxi) as ready choices beside generated points and uploads, so a reader can
   run the paper's real-data experiments without preparing files by hand. To be brainstormed after the result-set
   clean-up.
6. **Not done, by choice:** hardware counters and applications in 3D; 3D in the Quadtree tab's operation session
   (stepping through an operation's reads and misses; the Octree tab shows the 3D tree and a query's reads, but no
   misses); `perf mem`;
   vendor events through libpfm. A van Emde Boas or B-skip variant is not planned (decisions 2026-11-30).

## Open points for the supervisor

- ~~Is the kd-tree acceptable as shipped (nanoflann) for the real-application comparison?~~ Yes (decisions, 2026-11-22).
- Which real data set and application does he have in mind?
- `tombstone32` is built (findings, "The tombstone variant"): should the report present it as a variant, or only as the
  bounded gain the update split predicted?
- Is a proved I/O bound expected in the report, and would he read the proofs of `docs/cache-analysis.md`?
