# Plan

Rewritten 2026-11-30. The plan of 2026-11-20 (steps 0 to 5) is finished except for what is listed under "Open"; the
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

## Open

1. **The report.** `docs/report-draft.md` is an export of the Claude Docs draft; the Doc is the master. The items
   marked `[YOU]` and `[CHECK]` were taken out of it on 2026-12-03 and are kept in `docs/report-notes.md`; they are
   still open: the proofs of section 4 have been read by nobody else, the taxi licence wording and the Foresight
   citation are unchecked.
2. **3D numbers of the kd comparison are not collected.** The tab and `sqt_bench --mode kd --dim 3` run it; no result
   files or findings exist yet. A run needs a row in `docs/results-index.md` and a section in findings.
3. **Step 0 of the old plan, never checked:** reproduce one laptop result on the PC (the kd comparison at 100,000 points,
   uniform) within the laptop's noise. `docs/findings.md`, "The advantage of 2026-11-11 on the PC: the machine, not the
   code" says why this matters.
4. **Unexplained:** the L1 gap between simulated and measured misses (1.3 to 2.4 times) and the hardware erase time at
   100,000 points (findings, "Step 5, hardware").
5. **Two early questions** (`docs/open-questions.md`, 1 and 2): whether the skip levels pay for the start of a range
   query on a 2^32 grid (section 6.4 of the report suggests not, on uniform data), and whether a range query's answer
   depends on the seed (it should not).
6. **`sqt_bench --mode app --csv` fails at every n** ("the application workloads need 2 * n distinct points"), so
   `scripts/run_step3.sh` and `run_step3b.sh` do not run, on the host or in the image. `app_workload.cpp` enlarges the
   point pool only for generated distributions; since csv input takes the first n points (decisions 2026-11-23) the
   pool holds n. Fixing it decides which points an application run uses, so it waits for the owner. Found 2026-12-08.
7. **Not done, by choice:** hardware counters and applications in 3D; 3D in the Quadtree tab's session; `perf mem`;
   vendor events through libpfm. A van Emde Boas or B-skip variant is not planned (decisions 2026-11-30).

## Open points for the supervisor

- ~~Is the kd-tree acceptable as shipped (nanoflann) for the real-application comparison?~~ Yes (decisions, 2026-11-22).
- Which real data set and application does he have in mind?
- `tombstone32` is built (findings, "The tombstone variant"): should the report present it as a variant, or only as the
  bounded gain the update split predicted?
- Is a proved I/O bound expected in the report, and would he read the proofs of `docs/cache-analysis.md`?
