# Making the skip quadtree cache-efficient (COMP 4905): draft report

**Status: a draft written by the assistant from the repository (2026-11-23). Read it and rewrite it in your own words.**
Every number below comes from `docs/findings.md` (the section is named in brackets) and is measured on the PC
(i5-10500, L1d 32 KiB, L2 256 KiB, L3 12 MiB) unless it says "laptop". `[CHECK]` marks a claim you should verify,
`[YOU]` marks something only you can supply (supervisor's wishes, wording, figures). Nothing here has been proofread
by anyone but me.

---

## Abstract (draft)

The skip quadtree (Eppstein, Goodrich, Sun, 2008) is a dynamic structure for multidimensional points with
logarithmic point location, insertion, deletion and approximate range and nearest-neighbour queries. Its natural
implementation is pointer-based and its 64-byte nodes are scattered, so one search touches many cache lines. We built
a baseline, traced every node access, replayed the trace through a cache simulator and a model of the test machine,
and checked the result with hardware counters. Three changes cut the misses: references that say whether they point
to a leaf (16-byte leaves), 32-byte nodes, and a relayout that puts the copies of a cell, its tower, side by side.
Together they remove 53 to 56 percent of the simulated L1 misses of a point location and 45 to 49 percent of the
measured ones, and make a location 21 to 27 percent faster at 100,000 points and 38 to 41 percent at 1,000,000.
Against a kd-tree (nanoflann) the quadtree is still 2.6 to 3.8 times slower at nearest neighbour and 5 to 6.5 times
slower at erase, but a whole-cell shortcut makes large range queries up to 3 to 25 times faster on clustered and
real data. In 3D the compaction gives the whole gain and the tower order adds almost nothing.
**[YOU]** check that these are the claims you want in the abstract.

---

## 1. Introduction

**[YOU]** Motivation (why cache behaviour matters for pointer-based spatial structures; the application the
supervisor had in mind: the plan asked "which application", it was never answered; the LiDAR / map-window / nearest
neighbour uses are the ones the application benchmark mimics).

Research questions, as the project actually ran:

1. Where do the cache misses of a skip quadtree come from? (findings, "Baseline: where the misses of one point
   location come from")
2. How much can a better memory layout remove, and does the saving show on real hardware?
3. How does the result compare with a kd-tree, which is what a practitioner would otherwise use?
4. Does it hold on real point sets, under updates, and in 3D?

Contributions: a baseline implementation with an access tracer, a cache simulator and counters; four layouts of the
tree; a comparison against nanoflann on generated distributions and two real point sets (GeoNames, NYC taxi); a web tool to look at all of it.

## 2. Background

- **The structure.** A compressed quadtree over integer points on a 2^32 grid, plus a stack of sparser copies
  (skip levels): a cell that is in level i is also in level i-1, and each stored cell has a pointer down to its copy.
  A search starts at the sparsest level and goes down. Definitions and invariants: `docs/paper-notes.md`.
- **Where we differ from the paper.** Our range query uses the skip levels once to find the smallest stored cell that
  contains the box and then walks level 0, so it has no O(log n + eps^(1-d)) bound; the nearest-neighbour query is a
  simplified one (the arXiv v1 has none) (`docs/paper-notes.md`, `docs/open-questions.md`). **[YOU]** say whether that
  is acceptable for the report; it was never confirmed with the supervisor.
- **Cache model.** Two views: the ideal-cache model (block size B, cache size M, fully associative) and a model of the
  machine's L1/L2/L3 (set-associative, 64-byte lines). `docs/measurement.md`.
- **Related work.** Skiplists with Foresight (Cory, Sulimany, Petrank, 2026): storing the successor's key in a node to
  avoid loading it; our reference tag is a lighter form. dminor/skip-quadtree (a static, pointer-based
  implementation, 2013), not measured. `docs/open-questions.md`, R1 and R2. **[CHECK]** the Foresight details against
  the paper before citing (the note says only part of it was read).

## 3. What we built

### 3.1 The tree and its variants

| Variant | Node | What changes | Ideas it tests |
|---|---|---|---|
| `baseline` | 64 B (2D), 104 B (3D) | the paper's structure, pointers | |
| `compact` | 16 B leaves | a tag bit in each reference says leaf or not; `parent` and `level` dropped | smaller references |
| `compact32` | 32 B nodes (2D) | 32-bit references, so two nodes per line | smaller nodes |
| `tower32` | as `compact32` | `relayout()` or `bulk_build` puts the copies of one cell next to each other, in tower order | tower order |
| `tombstone32` | as `tower32` | an erase marks the leaf dead with one bit in its parent's slot | cheaper erase |

All variants pass the same randomized tests (brute-force comparison of every operation, invariants, 2D and 3D, under
ASan and UBSan). Details: findings "Compact tree, stage 1", "Compact32 and tower32", "The tombstone variant".

### 3.2 The whole-cell shortcut

*(Everything about the shortcut, with the investigation methods, is collected in `docs/shortcut.md`; this section can be a summary of it.)*

A range query that finds a stored cell wholly inside the box does not need to walk it: tower32 keeps the points in
Morton order in two sorted arrays and answers the cell with one run (`report_all`). This is why large range queries
are fast (findings "Reporting a whole cell as one run of the Morton order") and **it is a trick, not a layout effect**:
with the shortcut off the quadtree is level with the kd-tree on large boxes at 1,000,000 points and slower at
100,000 ("Separating the whole-cell shortcut from the layout"). The same arrays are the overlay that keeps queries
valid through up to n/64 updates.

*Lesson worth a paragraph.* The shortcut's first rule fired for a cell only if that cell would hold at least 8
points under an even spread over the 2^32 domain. On a city (0.2 percent of the domain) it never fired, and the NYC
taxi windows tied the kd-tree where GeoNames won by 3 times. After checking that the data was valid we changed the
rule to "the cells of that level that hold a point hold at least 8 on average": taxi windows of 10,000 results went
from 0.96 to 0.28 of the kd-tree's time, uniform did not change, and no answer changed (0 mismatches in 23 files)
(findings "Why the taxi windows did not win"). The data set exposed a bug that generated data could not.

### 3.3 Tools

Access tracer (`NullTracer` and `RecordingTracer`), cache simulator, `perf_event_open` counters, `sqt_bench` (the
experiments), `sqt_server` and a React site. The tree is generic in the dimension; 3D is wired for the simulated
modes, the sweeps and a small 3D view. See the app section below and `docs/architecture.md`.

## 4. Method

- **Misses.** *Simulated* misses per operation come from replaying the trace of 20,000 operations (the first fifth
  warm up) through the machine model; *measured* ones from the counters on the untraced tree (200,000 operations,
  median of 5 repeats, pinned to one CPU, governor `performance`). They are different quantities
  (`docs/measurement.md`).
- **Machines.** The laptop (Arch) produced the early runs; the PC (`khang-tran-pc`) the later ones. Sets from two
  machines are never mixed. **[YOU]** the PC's step 0 check "reproduce one laptop result on the PC" was not done.
- **Data.** Generated: uniform, clustered, diagonal, nested, gaussian, exponential, grid, ring, zipf. Real: GeoNames
  (2,000,000 places, Web Mercator; CC BY 4.0) and NYC 2014 yellow-taxi pickups (2,000,000 distinct cells).
  `docs/datasets.md`. **[CHECK]** the taxi licence wording was written by an agent and not verified.
- **PCL's octree.** PCL 1.14.1 `OctreePointCloudSearch` (it has no quadtree), 2D points at z = 0, coordinates quantised
  to 24 bits because PCL is float32, leaf voxel from a depth parameter (`--pcl-depth`); vendored headers
  (`backend/third_party/pcl`). Results: findings "The skip quadtree against PCL's octree". Short version: slower than
  the quadtree at every query at 1,000,000 points (4 times at locate, 5 to 27 times on large boxes, because it has no
  whole-box step either), faster at updates (about 3 times) and builds; no depth tuned for clustered data makes it competitive.
- **The kd-tree.** nanoflann 2.0.1, single-threaded static, leaf size 10 and 20, "as shipped", with the kd-tree
  rebuilt from the live points where the comparison needs a baseline after updates (decision 2026-11-22). **[YOU]**
  the plan asked whether this is acceptable as the comparison; the answer recorded is yes.
- **Application workloads** (`--mode app`): nearest stored point, eps-neighbourhood, map windows of about 100, 1,000
  and 10,000 points, a 32 x 32 heat map, moving points.
- **Seeds and noise.** Two or three seeds per configuration. The simulator is not bit-deterministic (about 4 percent
  between runs of one binary, from the arena's address), so differences below 5 percent are read as nothing. Counters
  are multiplexed (each event counts for about 83 percent of the time; cycles 65 percent) and scaled.

## 5. Results

### 5.1 The layout, simulated

Uniform points, simulated L1 / last-level misses per operation, 100,000 and 1,000,000 points (findings "Compact32
and tower32"; the sweeps on five more distributions are in "Step 5"):

| locate | baseline | compact | compact32 | tower32 |
|---|---|---|---|---|
| 100,000 | 20.75 / 4.79 | 14.33 / 2.78 | 11.49 / 1.80 | 9.10 / 1.74 |
| 1,000,000 | 29.21 / 13.28 | 20.41 / 8.71 | 16.50 / 6.72 | 13.16 / 5.41 |

tower32 saves 56 and 64 percent (100,000) and 55 and 59 percent (1,000,000). The steps repeat on gaussian,
exponential, grid, ring and zipf: tower32 removes about 53 percent of the L1 misses of a locate, 42 to 44 of a nearest
neighbour, 35 to 40 of an erase and 46 to 61 of a range query at 1,000,000 points; no distribution reverses anything.
Placing a new cell in the free half of its copy's block at insert time did nothing (tried and removed); the gain
needs a global order, hence `relayout()`.

### 5.2 The layout, on the hardware

`scripts/run_step5_hw.sh`, findings "Step 5, hardware". tower32 against the baseline, percent fewer L1 misses
(simulated / measured) and percent less time:

| set, n | locate L1 | locate time | nn time | range time |
|---|---|---|---|---|
| uniform, 100,000 | 56 / 45 | 21 | 12 | 21 |
| uniform, 1,000,000 | 55 / 49 | 41 | 26 | 38 |
| GeoNames, 1,000,000 | 53 / 46 | 38 | 30 | 54 |
| taxi, 1,000,000 | 53 / 47 | 38 | 28 | 63 |

- The simulator predicts the L1 saving within 12 points for locate and erase. The hardware removes far more of the
  last-level misses than the simulator (68 to 93 percent against 41 to 79 at 1,000,000 points); a prefetcher that
  likes the tower order is the suspect, untested.
- Measured L1 misses are 1.3 to 2.0 times the simulated ones at 100,000 points and 1.7 to 2.4 at 1,000,000. The gap
  grows with n, so it is not a fixed cost. Unexplained. **[YOU]** decide whether to say "unexplained" or spend time on
  it (a first test would be a locate loop over a plain array of the same footprint).
- The erase does not follow: at 100,000 points tower32's erase saves 29 to 36 percent of L1 misses and about 90
  percent of last-level misses yet only 5, 2 and -3 percent of time (22 to 25 percent at 1,000,000). Unexplained.
- Hardware counters first became readable on the night of 2026-11-22 (after `perf_event_paranoid` was lowered); everything on the PC before that was simulated and timed only
  (the laptop's earlier counter runs are in "Compact32 and tower32").

### 5.3 Against a kd-tree

Ratio of the quadtree's time to nanoflann's (below 1: the quadtree is faster). Static queries, GeoNames,
1,000,000 points ("A real point set: GeoNames", then re-run under the new rule):

| query | ratio |
|---|---|
| nearest stored point | 2.6 |
| eps-neighbourhood, ~100 points | 1.4 |
| map window, ~100 points | 1.0 |
| map window, ~1,000 points | 0.87 |
| map window, ~10,000 points | 0.25 (after the rule change; 0.33 before) |
| heat map 32 x 32 | 1.3 |

At 100,000 points the quadtree is further behind on every row but the 10,000-result window (0.52 before the rule
change). On generated data, large boxes on clustered points at 1,000,000: side 0.1 takes 0.04 of the kd-tree's
time, side 0.01 0.43, a thin box (aspect 100) 0.31; uniform 0.35, 1.19 and 0.92 ("Timings re-run under the
occupied-cell rule"). The win grows with how clustered the set is (ring and zipf the most; the grid, with no
clusters, behaves like uniform). **Honest summary:** the kd-tree wins nearest neighbour and small queries; the
quadtree wins large windows, and that win is the shortcut, which a kd-tree with a sorted array per subtree could
copy. The memory cost: 56 bytes per point against 21 for the kd-tree's index plus its points.

### 5.4 Updates

("Updates: which half is slow", "The tombstone variant".) The erase is the slow half: 483 ns against 74 for the
kd-tree at 100,000 points (6.5 times), 944 against 192 at 1,000,000 (5 times), because nanoflann only marks the
point removed. Our insert is faster than the kd-tree's (359 against 608; 683 against 915). The tombstone variant makes
the erase 30 to 35 percent cheaper (319 ns at 100,000), which is the bound the analysis gave (locate cost plus one
bit), and with no rebuild it ties the kd-tree on an erase-and-insert pair at 100,000 points (337 against 337 ns) and
is within 16 percent at 1,000,000. The price: the tree holds twice the nodes after n pairs, large boxes are 1.5 to
1.6 times slower, and every rebuild policy tried (threshold 0.5, 0.25, 0.1) costs about what plain tower32 costs or
more. No threshold dominates; the default 0.5 is provisional. **[YOU]** decide the default and whether to present
the tombstone as "bounded gain".

### 5.5 3D

(`sqt_bench --dim 3`, simulated only; "Step 5".) Uniform, 1,000,000 points, locate L1 misses: baseline 40.0, compact
18.7, compact32 18.8, tower32 18.8: the compaction saves 53 to 55 percent and the tower order nothing. In 2D the
three steps remove 30, 19 and 19 percent. Plausible, untested: a 3D internal node is a full 64-byte line, so a tower
has no neighbour in the same line. A smaller 3D node (fewer bits per reference) would test it. The 3D tree view and the
3D sweeps exist; 3D hardware, kd and application runs do not (decision 2026-11-22).

### 5.6 Things that did not work

Kept in the report because they are results: a branch-free boundary walk for small queries (no gain), placing new
cells next to their copy (no gain), the paper's critical-square range search (3 to 10 times slower than the
kd-tree), tuning only the kd leaf size (the choice moves the ratio by tens of percent, so both 10 and 20 are
reported), the rebuild thresholds of the tombstone (none dominates).

## 6. Discussion and limits

- **What is solid:** the layout gain (simulated and measured, three point sets, two sizes); the kd-tree's win at
  nearest neighbour; the large-window win and its cause (the shortcut); the update split.
- **What is not:** one machine for hardware numbers (the laptop's older counters are separate); counters multiplexed;
  two seeds; the heat-map row is lopsided (we count, the kd-tree lists); the moving-points radius is a fixed fraction
  of the domain (6 km on the taxi set); 2D only on real data; the L1 gap and the erase time at 100,000 points are
  unexplained; the shortcut threshold 8 was never tuned.
- **Known data flaws:** insert rows for seed-dependent distributions (2D zipf, 3D clustered and zipf, and the older
  clustered insert rows) are artifacts, because the inserted points come from another seed's clusters; the first
  GeoNames hardware files are labelled with a wrong n (they hold 2,000,000 points). Both are written in the findings.
- **Threats to validity [YOU]:** nanoflann and PCL's octree (as a quadtree on z = 0) as the only other indexes; no comparison with a space-filling-curve array or an
  R-tree; the quadtree is built with `bulk_build`, a kd-tree build is cheaper (14 to 18 ms against 29 ms at
  100,000 points).

## 7. Future work

Hardware counters for 3D, kd and application runs; explaining the L1 gap and the erase time; a smaller 3D node;
`perf mem` address sampling; vendor events through libpfm; a shortcut inside the kd-tree for a fair large-window
comparison; a tuned shortcut threshold; the paper's own range and nearest-neighbour searches. **[YOU]** pick the three
that matter. The repository's `docs/plan.md` and `docs/open-questions.md` hold the longer list.

## 8. How to use the app

### 8.1 Install and start

1. Requirements: Linux, a C++20 compiler, CMake 3.20+, Ninja, Node.js 20+ and npm (Debian/Ubuntu: `sudo apt install
   build-essential cmake ninja-build nodejs npm`). The first build downloads cpp-httplib and nlohmann/json.
2. `make build` builds the C++ (Release). `make test` runs all tests. `make serve` builds the website and serves it at
   http://127.0.0.1:8080.
3. For development: leave `make serve` running and, in `frontend/`, run `npm run dev` (hot reload; `make web` does
   the same from the repository root and proxies `/api` to port 8080).
4. From another computer on your tailnet: `make serve HOST=<the PC's Tailscale IP>` and open
   `http://<that IP>:8080`; for hot reload run `npm run dev -- --host <that IP>` inside `frontend/` and open port
   5173. There is no login on either server, so anyone on the tailnet can run benchmarks.
5. Hardware counters need `sudo sysctl kernel.perf_event_paranoid=1` (2 or lower works); without it every counter
   shows "n/a" and the simulator still works. For stable timings use the `performance` governor
   (`sudo cpupower frequency-set -g performance`).

### 8.2 The three tabs

The page has three tabs, and the Explore tab has its own controls column (build and operations); the tab is kept in the URL (`#explore`, `#results`,
`#kd`).

**Explore a trace** (look at one run).
1. *1 Tree*: choose Points, Distribution, Tree (baseline, compact32, tower32), Node placement (malloc, arena,
   scatter) and Seed, then **Build tree**. The numbers under it are the points, skip levels and depth.
2. *2 Operations to trace*: pick an operation (locate, insert, delete, approximate range as box or ball, approximate
   nearest neighbour), how many, the query points (uniform or at stored points), epsilon and range side, then **Run
   operations**.
3. *3 Cache model*: "this machine" (its L1/L2/L3) or the ideal cache (block size B, cache size M). It shows the misses
   per operation.
4. *4 Inspect one operation*: pick an operation number and step through its accesses; each shows the node, its skip
   level, its address, and which cache level served it.
5. The panels: **Address over time** (every access, coloured by the level that served it), the **Memory map** (every
   cache block of the tree in address order, coloured by misses; scroll to zoom, drag to pan, double-click to fit), and
   the **Structure** view (button with the network icon: one skip level at a time, a build replay, the path of the
   selected operation).
6. Toolbar buttons: **Layers** compares the memory layout of the baseline and tower32 for the same tree and query,
   one canvas cell per cache line, coloured by skip level or by tower; the outlined lines are the ones the query
   reads, in order. **Box** shows a small 3D tree (an octree) and the cells and points one query reads in orange. The
   two panels with arrows collapse the sides.

**Results** (compare many runs).
1. The *sweep form* runs experiments from the page: point counts, **Dimension** (2D also measures hardware counters;
   3D is simulated only), variants, operations, distributions, node placement, ideal B and M, seeds, then **Run
   sweep**. Large point counts with counters take about a minute each.
2. *Result sets* lists the saved files in `results/` and this session's sweeps; tick the ones to overlay. Series from
   different hosts carry the host name.
3. The card's dropdown picks the view: a metric against n (misses, time, counters), where the misses are by skip level,
   locate cost as the tree is updated, or the update-and-query workload.

**Against a kd-tree** (the nanoflann comparison).
1. *Run comparison*: point counts, distributions, queries (at stored points or uniform), kd leaf size and seeds, then
   **Run comparison**.
2. The bar chart shows the quadtree's time divided by the kd-tree's for each query kind; below 1 means ours is faster.
   The "result set" dropdown lists every comparison saved in `results/`.

### 8.3 Running experiments from the command line

`build/sqt_bench --help` lists every option. The ones used for the report:

| What | Command (abridged) |
|---|---|
| simulated and measured misses for the four layouts | `scripts/run_step5_hw.sh 2` |
| simulated miss sweeps on five distributions and 3D | `scripts/run_step5_sweeps.sh` |
| update split, shortcut on/off | `scripts/run_step1.sh 2`, `scripts/run_step2.sh` |
| applications on GeoNames and taxi | `scripts/run_step3.sh`, `scripts/run_step3b.sh` |
| tombstone | `scripts/run_tombstone.sh` |
| any one run | `build/sqt_bench --mode both --dist uniform --n 100000 --variant tower32 --alloc arena --op locate --pin 2` |

Each command writes one `results/<host>-<time>.json`. Rules: pin to one CPU, keep the machine quiet, cap memory
(`ulimit -v`), size range boxes to the data, and wait a second between commands (`AGENTS.md`, "Running long
benchmarks"). Add a row to `docs/results-index.md` for every new family of files; `make check-docs` fails otherwise.

### 8.4 Reading a result

- `L1 sim` and `LLC sim` are simulated misses per operation; `L1 hw` and `LLC hw` are counter values from the untraced
  tree; "n/a" means the counter could not be read (never zero).
- Times are wall-clock nanoseconds per operation (median of the repeats); trust ratios between rows of one run more
  than absolute values.
- A label ending in "seed N" belongs to one seed; the pages group the seeds of a set and average them.

## Appendix: what to do before submitting

1. **[YOU]** Read sections 1, 2 and 6 first; they hold the most judgement. Rewrite the abstract once the claims are
   settled.
2. **[CHECK]** the taxi licence wording (`docs/datasets.md`), the Foresight citation, and every number you copy: the
   source section is named in brackets, and the tables can be regenerated (`scripts/hw5_table.py`,
   `scripts/sweep5_table.py`).
3. **[YOU]** Decide: the tombstone default threshold, the move radius scaling, whether to fix the insert-operand seed
   artifact, and whether to explain the L1 gap and the 100,000-point erase time before the deadline.
4. Run `make fmt` where `clang-format` exists, then `make test` and `make e2e`.
5. Look at the 3D view and the Layers view yourself; they are checked only by tests and screenshots
   (`frontend/test-results/`).
6. Two measurements were never made: step 0's reproduction on the PC, and 3D counters.
