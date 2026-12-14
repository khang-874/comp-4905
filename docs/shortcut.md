# The whole-cell shortcut: what it is, what we found, and the tricks used to find it

One page that collects everything about the shortcut. The numbers live in `docs/findings.md` (section names are given
for each) and the decisions in `docs/decisions.md`; this page is the story and the method, so a reader (or the report)
does not have to piece it together from five places.

## 1. What it is

A range query on a quadtree reaches cells that lie **wholly inside** the query box. Every point under such a cell is an
answer, so nothing needs to be tested. The baseline still has to *visit* the cell's nodes to list or count the points,
and that visit is a chain of dependent loads (pointer chasing) with unpredictable branches.

The shortcut (`report_all` in `compact32_quadtree.hpp`, tower32 and tombstone32 only) answers such a cell without
visiting it:

1. `bulk_build` keeps the level-0 points in **Morton (Z-order) order**, with their 64-bit keys: `scan_pts_`,
   `scan_keys_` (16 more bytes per point; 72 against 56 bytes per point).
2. The points under a cell are **one contiguous run** of that order: the cell is `[corner, corner + 2^k)` on each
   axis, so its keys are `[morton(corner), morton(corner) + 4^k - 1]`.
3. Two binary searches (`lower_bound`, `upper_bound`) give the run. **Counting** is the difference of the two
   positions; **listing** is one `insert` of the run (a memcpy).
4. Updates do not throw the arrays away (the *overlay*): an erased array point goes into `dead_` (sorted indices), an
   inserted point into `add_keys_`/`add_pts_` (sorted). A whole-cell answer takes the run, subtracts the erased
   indices inside it (one binary search) and adds the inserted points inside the key range (one more). Erasing a
   point inserted since, or re-inserting an erased one, just undoes the entry. Past `max(256, n/64)` entries the arrays
   are dropped, and `rebuild()` makes them again.
5. A cell is answered this way only if it is worth two binary searches: the **threshold rule** (section 3).

Only D = 2, untraced trees (a traced tree has to report node reads, so the simulator always measures the plain walk,
that is "shortcut off"). One runtime flag, `set_shortcut` / `--shortcut on|off`; it is the same flag as the overlay
(`--overlay`), because both live on the arrays (decision 2026-11-20).

## 2. What we found, in the order we found it

| # | Question | Answer | Where |
|---|---|---|---|
| 1 | Why are large boxes 2 to 3 times slower than the kd-tree? | Not the work (about 37 instructions per result in both) but the **branches**: 1.44 mispredictions per result against 0.23, in `report_all`'s walk over subtrees wholly inside the box | findings, "Why large range queries were slow: mispredicted branches" |
| 2 | Can the walk be made branch-free? | Yes (iterative, arithmetic on the top bit of the child reference): mispredictions 1.44 to 0.03 per result, counting 17.5 to 10.0 ns per result. The gap to the kd-tree shrank by a third but did not close (36 cycles per result against 20): what remained was a chain of dependent loads. Prefetching the children did not help (13.9 against 13.6 ns per leaf) | same section |
| 3 | Can the subtree be skipped altogether? | Yes: Morton run, two binary searches. Clustered box of side 0.1: 0.25 of the kd-tree's time (was 2.18); nested 0.06. Small boxes unchanged | findings, "Reporting a whole cell as one run of the Morton order" |
| 4 | Do updates ruin it? | The first version dropped the arrays at the first update. The overlay keeps them up to n/64 updates; a rebuild (22 ms at 100,000 points) rarely pays | findings, "Updates and the sorted points" |
| 5 | Is the win the layout (cache) or the shortcut? | **The shortcut.** With it off, the quadtree is level with the kd-tree on large boxes at 1,000,000 points and 1.5 to 1.6 times slower at 100,000. With it on, 2.9 to 18 times faster, except uniform 100,000 (1.2 times slower) | findings, "Separating the whole-cell shortcut from the layout" |
| 6 | Why did the win vanish on the NYC taxi data? | The threshold rule assumed an even spread over the whole 2^32 domain; a city fills 0.2 percent of it, so the shortcut **never fired** (0 percent of a window's points). Not bad data, not the lattice | findings, "Why the taxi windows did not win" |
| 7 | Does the fix hold up? | Rule changed to occupied cells: taxi window ratio 0.96 to 0.28; uniform unchanged; 0 mismatches in 23 files | same, decision 2026-11-22 |

Consequences to state in the report:

- **The large-window win is a trick, not a layout effect**, and it is a statement about **nanoflann's** box search
  (`findWithinBox` tests every point of every bucket it reaches, with no "wholly inside" step). A kd-tree whose points
  are in tree order could do the same; we did not build one (decision 2026-11-11). The same holds for any index that
  stores its points in space-filling-curve order.
- The shortcut does nothing for small boxes, locate, nearest neighbour or updates (it costs updates about 0.5 us while
  the overlay holds entries).
- The simulated cache misses never include it (traced trees walk), so "on versus off" is a wall-time contrast only.

## 3. The threshold rule and how it was fixed

Two binary searches cost more than walking a small subtree, so small cells still walk. **Rule v1** (until 2026-11-22):
answer a cell from the arrays if it "would hold at least `kScanMin` = 8 points if the points were spread evenly over
the domain". With no threshold, the side-0.01 box on uniform data got 20 percent slower.

v1 counts the *domain*, not the data. On a set that fills a millionth of the domain (a city) every cell of the size a
window needs expects almost no points, so none qualified, though a cell might hold hundreds of thousands.

**Rule v2** (current): answer a cell if the **occupied cells of its level average at least 8 points**
(`size_ >= kScanMin * scan_occ_[level]`). `bulk_build` fills `scan_occ_` in one pass over the sorted keys: two
neighbouring keys are in different cells of level k exactly when their xor has more than 2k bits. For uniform points
this is v1 (times unchanged); for clustered ones it follows the clusters; it needs no scale and no position.

The threshold 8 was **not tuned**. Open question for the report.

## 4. The tricks used to investigate

These are worth reusing, and worth a paragraph in the method section.

1. **A switch, not a rewrite.** `--shortcut off` builds no arrays, so "off" is the tree as it was before the shortcut,
   in time and in memory (a template parameter would have doubled the variants). Every claim of the form "X is due to
   the shortcut" is a run with the switch on and off, same data, same seed.
2. **Counting branches and instructions with `perf_event_open`** around the queries, to split time into work
   (instructions per result), stalls (cycles per result) and mispredictions. This is what showed the problem was
   branches, not work.
2b. **Ruling out explanations one by one**: node order in memory (visit order was forward within 2 nodes in 75 percent of steps; a sequential scan costs 0.5 ns per slot), the small-tree control (the same walk on 3,000 points ran at 2 ns per leaf because the predictor memorised the pattern, at 10,000 and more it could not), prefetching, and an iterative walk without removing the branches. Each was a small program or flag, not a redesign.
3. **Per-result cost** (`--mode walk`): ns, cycles and branch misses per reported point, for counting and for listing
   separately (listing was not the difference), over boxes from side 0.001 up to the whole domain.
4. **Changing one property of the data at a time** (`scripts/taxi_controls.py`): the taxi set stretched to fill the
   grid (x557), moved off its lattice, and both. This separated "the data is small", "the data is on a lattice" and
   "the data is a city". Result: the lattice was irrelevant, the size mattered, the shortcut was the mechanism.
5. **Replaying the query outside the tree** (`scripts/window_decomposition.py`, 60 windows per file): decompose each
   window into whole cells and report how many points lie in cells holding at least 8 points (the most any rule could
   answer from the arrays: 92 to 94 percent on all three sets) against the share the old rule actually answered
   (GeoNames 75, stretched taxi 35, taxi 0). This pinpointed the rule without touching the tree.
6. **Controls on both sides of a change**: six old-rule controls built from the binary before the change
   (`scripts/run_occ_rule.sh`, `RULE=old BENCH=<old binary>`), then the new rule; every answer compared with the
   kd-tree's (mismatch count in the file).
7. **Check the data before blaming the tree**: valid coordinates, the shape of the set (patch 0.18 percent of the
   domain, 90 percent of points in 1 percent of it, 115,904 distinct x values), and only then the algorithm.
8. **A first fix that measured null was kept as evidence**: measuring the rule against the smallest cell containing all
   points changed nothing (139,844 against 140,470 ns), which showed the spread *inside* the cell mattered, hence
   "occupied cells".
9. **Correctness first, with a test that can fail**: tests compare counts and lists against the insert-built tree and
   brute force, through updates and the overflow; removing the subtraction of erased indices makes them fail;
   `corner_set_matches_brute` (a dense core in a corner plus strays, sizes 1 to 4,000, shortcut on and off) pins the
   rule v2 case; the tests also pass under the address and undefined-behaviour sanitizers.
10. **Say what the baseline is.** The kd-tree is nanoflann as shipped, tuned only in leaf size (`kdleaf *` runs),
    and every result sentence names it.
11. **Generated data hid a bug that real data exposed.** Uniform and the generated clusters were spread across the
    domain, so rule v1 passed on all of them. Keep at least one real set that is small relative to the domain.

## 5. Costs and limits (say these in the report)

- 16 more bytes per point (72 against 56) and a one-pass build (22 ms at 100,000 points, about 220 ns per point).
- Applies to untraced D = 2 trees; the 3D and simulated results never use it.
- Dropped after n/64 updates until `rebuild()`; best for trees that are built, queried much, and updated in bursts.
- Query cost of an overlay grows with its size (36 us with up to 100 entries, 225 us with 1,000 on the nested data,
  because each whole cell does its own two searches).
- Timings taken on non-uniform sets before 2026-11-22 are conservative for large windows (rule v1); the reruns are
  labelled `rerun *` (`docs/results-index.md`).

## 6. Open

- Threshold `kScanMin` = 8 untuned; a per-level or measured threshold is not tried.
- A kd-tree (or any tree) given the same trick, for a like-for-like large-window comparison, is not built.
- Cheaper overlay maintenance (merge entries into the arrays in one pass) is not tried.
- Whether PCL's octree has an equivalent is covered in findings, "The skip quadtree against PCL's octree".

## 7. Pointers

Code: `backend/core/include/sqt/compact32_quadtree.hpp` (`report_all`, `scan_occ_`, `kScanMin`, `note_insert`,
`note_erase`, `set_shortcut`). Scripts: `scripts/run_step2.sh`, `scripts/run_occ_rule.sh`,
`scripts/window_decomposition.py`, `scripts/taxi_controls.py`. Result families: `kd5 *`, `step2 kd *`, `step2 walk *`,
`occ-rule *`, `rerun step2 kd *` (`docs/results-index.md`). Decisions: 2026-11-11, 2026-11-20 (two entries),
2026-11-22.
