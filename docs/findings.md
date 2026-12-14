# Findings

Measured results that guide the design, with the conditions they were measured under. Each entry says what was
run, what came out, and what it does and does not show. Hypotheses are marked as such.

**Contents, by topic.** The sections below are in the order they were measured; this list groups them. Section names are
cited by `docs/results-index.md` and the report, so they are not renamed.

- Where the misses come from, and what a layout could gain:
  - [Baseline: where the misses of one point location come from](#baseline-where-the-misses-of-one-point-location-come-from)
  - [What-if layouts: ordering and node size (hypotheses 2 and 3)](#what-if-layouts-ordering-and-node-size-hypotheses-2-and-3)
  - [Head reads of nodes the search does not enter](#head-reads-of-nodes-the-search-does-not-enter)
  - [Where the compact tree's remaining misses are, and what a static layout could reach](#where-the-compact-trees-remaining-misses-are-and-what-a-static-layout-could-reach)
- The variants:
  - [Compact tree, stage 1: tagged references and 16-byte leaves](#compact-tree-stage-1-tagged-references-and-16-byte-leaves)
  - [Compact32 and tower32: 32-byte nodes, and a relayout in tower order](#compact32-and-tower32-32-byte-nodes-and-a-relayout-in-tower-order)
  - [The tombstone variant: erase cost, query tax and the rebuild threshold](#the-tombstone-variant-erase-cost-query-tax-and-the-rebuild-threshold)
- Keeping the layout under updates:
  - [How fast the tower layout degrades under updates, and what a relayout costs](#how-fast-the-tower-layout-degrades-under-updates-and-what-a-relayout-costs)
  - [What `relayout()` costs, with its own cache misses](#what-relayout-costs-with-its-own-cache-misses)
  - [How often to relayout: the amortized cost](#how-often-to-relayout-the-amortized-cost)
  - [Building the tower layout in one pass](#building-the-tower-layout-in-one-pass)
  - [Rebuilding with `bulk_build` instead of `relayout()`](#rebuilding-with-bulk_build-instead-of-relayout)
  - [Updates and the sorted points](#updates-and-the-sorted-points)
  - [Updates: which half is slow, and what a tombstone could save](#updates-which-half-is-slow-and-what-a-tombstone-could-save)
- Range queries and the whole-cell shortcut:
  - [Why large range queries were slow: mispredicted branches](#why-large-range-queries-were-slow-mispredicted-branches)
  - [Reporting a whole cell as one run of the Morton order](#reporting-a-whole-cell-as-one-run-of-the-morton-order)
  - [Small queries: a branch-free boundary walk did not help](#small-queries-a-branch-free-boundary-walk-did-not-help)
  - [Range queries: the box, the paper's ball, and the paper's critical-square search](#range-queries-the-box-the-papers-ball-and-the-papers-critical-square-search)
  - [Separating the whole-cell shortcut from the layout](#separating-the-whole-cell-shortcut-from-the-layout)
  - [Why the taxi windows did not win](#why-the-taxi-windows-did-not-win)
  - [Timings re-run under the occupied-cell rule](#timings-re-run-under-the-occupied-cell-rule)
- Against nanoflann and PCL:
  - [Against a kd-tree (nanoflann), 100,000 points](#against-a-kd-tree-nanoflann-100000-points)
  - [The comparison at 1,000,000 points](#the-comparison-at-1000000-points)
  - [Tuning the kd-tree's leaf size](#tuning-the-kd-trees-leaf-size)
  - [Five more point distributions against the kd-tree](#five-more-point-distributions-against-the-kd-tree)
  - [The skip quadtree against PCL's octree](#the-skip-quadtree-against-pcls-octree)
  - [The advantage of 2026-11-11 on the PC: the machine, not the code](#the-advantage-of-2026-11-11-on-the-pc-the-machine-not-the-code)
  - [Why fewer misses did not make the quadtree faster](#why-fewer-misses-did-not-make-the-quadtree-faster)
- Real data:
  - [A real point set: GeoNames](#a-real-point-set-geonames)
  - [A second real point set: NYC taxi pickups](#a-second-real-point-set-nyc-taxi-pickups)
- More distributions, 3D and the hardware:
  - [Step 5: miss sweeps on five distributions, and 3D](#step-5-miss-sweeps-on-five-distributions-and-3d)
  - [What went wrong in the first hardware run (2026-11-23)](#what-went-wrong-in-the-first-hardware-run-2026-11-23)
  - [Step 5, hardware: real counters against the simulator](#step-5-hardware-real-counters-against-the-simulator)
- The cache bound and the van Emde Boas order:
  - [Van Emde Boas order: what-if at three sizes](#van-emde-boas-order-what-if-at-three-sizes)

## Baseline: where the misses of one point location come from

Measured 2026-10-31 on the i3-1005G1 (L1d 48 KiB 12-way, L2 512 KiB 8-way, L3 4 MiB 16-way, 64-byte lines),
with the baseline tree (one 64-byte node type), the `arena` allocator, seed 1, the machine cache model, 20,000
`locate` operations of which the first fifth is warm-up (16,000 counted). Compiled with plain `g++ -O2`, not
the CMake Release build; the totals agree with `sqt_bench --mode sim` (20.75 L1 and 4.79 last-level misses per
operation at n = 100,000).

The numbers first came from a throwaway program and were reproduced with `sqt_bench --mode breakdown`, which
now does the same for any variant:

```
build/sqt_bench --n 100000 --alloc arena --mode breakdown --out ''
```

It builds the tree untraced, traces the locates, replays the trace with `simulate`, and splits each access's
outcome by the skip level and node kind (leaf or internal) of the node it touched, and by the number of bytes
touched. Misses are counted per access here, not per block (the two agree for 64-byte-aligned nodes).

### What one locate touches (uniform points, uniform queries)

| n | skip levels | nodes in tree | events / op | distinct nodes / op | distinct 64-byte blocks / op | L1 misses / op | last-level misses / op |
|---|---|---|---|---|---|---|---|
| 100,000 | 19 | 324,941 | 82.2 | 36.4 | 36.4 | 20.75 | 4.79 |
| 1,000,000 | 22 | 3,247,714 | 97.5 | 44.0 | 44.0 | 29.21 | 13.28 |

- Distinct nodes equal distinct blocks: no two nodes visited by one query share a block. Every visited node costs
  a whole block.
- The 8-byte child-slot reads never miss (about 45 per operation, 0 misses). They read a node whose 16-byte head
  was just read. All misses come from the 16-byte head reads.
- The tree's nodes take about 20.8 MB at n = 100,000, against a 4 MiB last-level cache.

### By skip level (n = 100,000, uniform)

| level | events / op | L1 misses / op | last-level misses / op |
|---|---|---|---|
| 0 | 5.18 | 2.09 | 1.58 |
| 1 | 4.58 | 2.10 | 1.26 |
| 2 | 4.58 | 2.09 | 0.89 |
| 3 | 4.60 | 2.09 | 0.55 |
| 4 | 4.58 | 2.05 | 0.29 |
| 5–9 | 4.5–4.6 | 2.03 down to 1.32 | 0.13 down to 0.00 |
| 10–18 | 3.3–5.1 | 0.87 down to 0.00 | 0.00 |

About 2 L1 misses per level for the lower levels, because a query visits about 2 nodes per level. The upper
levels are small and stay in the cache. The last-level misses come almost entirely from the bottom four levels
(4.3 of 4.79); at n = 1,000,000 from the bottom seven.

### By node kind

| n = 100,000, uniform | events / op | L1 misses / op | last-level misses / op |
|---|---|---|---|
| internal | 72.5 | 14.60 | 2.81 |
| leaf | 9.7 | 6.15 | 1.97 |

Leaves are 12% of the events but 30% of the L1 misses and 41% of the last-level misses. A leaf loads a block for
at most about 9 bytes of use.

### Other cases

| case | L1 misses / op | last-level misses / op |
|---|---|---|
| n = 100,000, uniform points, queries at stored points | 22.22 | 6.32 |
| n = 100,000, clustered, uniform queries | 2.19 | 0.49 |
| n = 100,000, clustered, queries at stored points | 23.10 | 6.41 |

Uniform queries on clustered data mostly land in empty space and stop near the top of the tree, so they hide the
cost. Queries at stored points are the representative case for clustered data.

### Hypotheses these suggest (not yet tested)

1. **The `down` hop.** About 2 nodes per level are visited: the node reached by following `down` (the same cell one
   level lower), then usually one child step. Placing the copies of one cell on different levels in the same block
   would make the `down` hop free. To check: how many of the visited nodes are reached by `down`, and how far
   apart in memory they are from the node they came from.
2. **Footprint.** Smaller nodes (for example a small leaf type) shrink the 20.8 MB toward the 4 MiB last-level
   cache, which could cut last-level misses even before any ordering.
3. **Order inside a level** (depth-first, van Emde Boas) should help the child steps. The relayout experiment
   measures how much.

## What-if layouts: ordering and node size (hypotheses 2 and 3)

Measured 2026-10-31, same setup as above (n = 100,000 uniform, `arena`, `locate`, seed 1, 20,000 operations with the
first fifth warm-up). The recorded trace of the baseline tree is rewritten as if the nodes were packed in a given
order (`--mode layout`, see `docs/architecture.md`); nothing was rebuilt, so the access pattern is the baseline's.
`built` at 64/64 reproduces the baseline (L1 20.75, last level 4.78).

```
build/sqt_bench --n 100000 --alloc arena --mode layout --B 64,256,1K,4K --M 1M --node-size 64 --out ''
build/sqt_bench --n 100000 --alloc arena --mode layout --B 64,256,1K,4K --M 1M --node-size 16/32 --out ''
```

Ideal-cache misses per operation, M = 1 MiB (the ideal rows with M = 32 KiB are in the full output):

| nodes | order | MB | B = 64 | B = 256 | B = 1K | B = 4K | machine L1 | machine L3 |
|---|---|---|---|---|---|---|---|---|
| 64/64 | built | 20.8 | 9.65 | 8.59 | 9.02 | 10.56 | 20.75 | 4.78 |
| 64/64 | bfs | 20.8 | 9.65 | 9.85 | 9.89 | 9.97 | 20.65 | 4.71 |
| 64/64 | dfs | 20.8 | 9.65 | 9.36 | 7.81 | 6.42 | 20.70 | 4.75 |
| 64/64 | veb | 20.8 | 9.65 | 9.23 | 7.51 | 6.90 | 20.66 | 4.75 |
| 64/64 | tower-dfs | 20.8 | 9.65 | 6.17 | 4.94 | 4.43 | 20.73 | 4.79 |
| 64/64 | tower-veb | 20.8 | 9.65 | 6.42 | 5.00 | 3.97 | 20.70 | 4.75 |
| 16/32 | built | 8.8 | 6.68 | 6.56 | 7.83 | 9.59 | 16.16 | 2.81 |
| 16/32 | bfs | 7.6 | 6.66 | 6.78 | 6.84 | 6.85 | 18.02 | 2.35 |
| 16/32 | dfs | 7.8 | 6.40 | 5.73 | 4.66 | 4.21 | 16.46 | 2.52 |
| 16/32 | veb | 7.8 | 6.80 | 5.52 | 4.76 | 4.56 | 17.16 | 2.60 |
| 16/32 | tower-dfs | 7.5 | 4.79 | 3.62 | 3.21 | 2.98 | 12.41 | 2.22 |
| 16/32 | tower-veb | 7.5 | 4.97 | 3.63 | 3.08 | 2.63 | 12.65 | 2.29 |

- With 64-byte nodes at B = 64 no order changes anything (9.65 for all), as expected: one node, one block.
- Grouping the copies of a cell across skip levels (tower orders) is the largest single effect once blocks are
  larger than a node: at 64/64 and B = 4K, 10.56 falls to 3.97 to 4.43. Plain depth-first and van Emde Boas order
  help less (6.4 to 6.9); breadth-first does not help. This supports hypothesis 1 (the `down` hop).
- Smaller nodes (16-byte leaves, 32-byte internal) cut the footprint from 20.8 to 7.5 to 8.8 MB and the machine's
  last-level misses from 4.78 to between 2.2 and 2.8. Together with a tower order, L1 misses fall from 20.75 to
  12.4 to 12.7.
- At small node sizes the order can hurt: `bfs` at 16/32 raises machine L1 misses (20.34 against 17.17 for the
  allocation order), so the order has to be chosen, not assumed.
- Packing: nodes are placed at a multiple of their size (at most 64), as an allocator would, so a 32-byte node never
  straddles a block. The first version of these rows packed nodes back to back; the 16/32 rows were redone on
  2026-11-01 (64/64 was unaffected).
- Limits: the sizes are assumed, not designed (does a 16-byte leaf hold what a leaf needs? see the node layouts in
  `skip_quadtree.hpp`); the tower orders assume the tree does not change, so they say nothing about updates; one
  seed and one n.

## Head reads of nodes the search does not enter

Measured 2026-10-31 on the same setup (n = 100,000 uniform, `arena`, `locate`, 16,000 counted operations, machine
model). Every miss of a locate is a 16-byte head read of some node (see the first section). Each head read is
classed by what the operation did next: it then read inside the node (child slot or `down`), it never did and the
node is internal (the child's cell did not contain the query), or the node is a leaf.

| class of head read | events / op | L1 misses / op | last-level misses / op |
|---|---|---|---|
| node then used | 26.16 | 13.80 | 2.61 |
| internal, never used | 1.19 | 0.80 | 0.21 |
| leaf | 9.68 | 6.15 | 1.98 |

- A leaf is read only to compare its point with the query; an internal node that is rejected is read only to test
  its cell. Both questions could be answered from a copy of the child's corner and size kept in the parent, without
  loading the child. That is up to 6.95 of 20.75 L1 misses (33%) and 2.19 of 4.79 last-level misses (46%) per
  locate. At n = 1,000,000: 9.65 of 29.21 and 4.82 of 13.28.
- With queries at stored points the shares are about the same (7.8 of 22.22 L1, 2.98 of 6.32 last level).
- This is an upper bound for the idea: the copies make the parent bigger, which costs misses of its own, and every
  insert and erase must keep them in step with the child.

## Compact tree, stage 1: tagged references and 16-byte leaves

Measured 2026-10-31, same setup as above (`arena` names the pools; seed 1; 20,000 operations of which the first fifth
warm up; machine cache model; plain `g++ -O2`, not the CMake Release build). `CompactSkipQuadtree` has the same shape
as the baseline for the same seed (324,941 nodes at n = 100,000) and passes the same randomized tests.

Simulated misses per operation (L1 / last level), uniform points and queries:

| operation | n | baseline | compact |
|---|---|---|---|
| locate | 100,000 | 20.75 / 4.79 | 14.33 / 2.79 |
| locate | 1,000,000 | 29.21 / 13.28 | 20.41 / 8.72 |
| insert | 100,000 | 25.03 / 9.26 | 17.12 / 5.33 |
| erase | 100,000 | 23.76 / 8.27 | 20.29 / 5.60 |
| range | 100,000 | 46.59 / 19.52 | 36.72 / 9.81 |
| range | 1,000,000 | 236.76 / 211.20 | 119.48 / 95.84 |
| nn | 100,000 | 50.17 / 15.00 | 43.13 / 10.05 |
| locate, queries at stored points | 100,000 | 22.22 / 6.32 | 15.32 / 3.59 |

- The tag bit does most of the leaf saving. A locate no longer loads the leaf at the end of each skip level, only the
  one it compares: leaf misses fall from 6.15 L1 / 1.98 last-level to 0.54 / 0.44 per locate, and distinct blocks
  per operation from 36.4 to 27.8. This is what the earlier "head reads of nodes the search does not enter" table
  was after, without storing anything in the parent. The 33% / 46% figures there were an upper bound for copying
  the child's corner into the parent; the tag gets 6.15 of the 6.95 L1 misses that table counted.
- What copies in the parent could still add is the 0.80 L1 / 0.21 last-level misses of rejected internal children and
  the one leaf compare. Small, and it would make the internal node two cache lines. Not built.
- Hardware counters (NullTracer, `g++ -O2`, pinned CPU 0, median of 3 to 7): locate at n = 100,000 L1d load misses
  42.9 to 27.4, last-level 10.5 to 5.8, dTLB 5.6 to 1.9; at n = 1,000,000 L1d 67.6 to 49.4, last-level 19.4 to 12.0.
  Time per locate changed from 1124 to 983 ns (n = 100,000) and between 1610 and 1635 to between 1364 and 1557 ns
  (n = 1,000,000): the machine's timings varied by tens of percent between runs, so only the counters are firm.
- Limits: the leaf's level is kept in a side table used only by the tracer and the invariant check (a real build
  would drop it); one seed, one machine; the pools do not support `scatter` or `malloc` placement.

## Where the compact tree's remaining misses are, and what a static layout could reach

Measured 2026-11-01, same setup; compact tree, uniform points and queries, `locate`, machine model.

- **The `down` hop is the main remaining cost.** The first read of a node reached through a `down` link is 18.0 events
  per locate and 8.46 of the 14.33 L1 misses (59%) and 1.23 of the 2.78 last-level misses (44%) at n = 100,000; at
  n = 1,000,000 it is 12.30 of 20.41 (60%) and 4.84 of 8.72 (55%). This is the ceiling of what putting a node next to
  its `down` target could save.
- **What-if estimate** (`--variant compact --mode layout`, node sizes leaf/internal in bytes; `built` at 16/64 gives
  14.33 / 2.79, the real tree, so the estimator reproduces it):

| nodes | order | n | machine L1 | machine last level |
|---|---|---|---|---|
| 16/64 (now) | built | 100,000 | 14.33 | 2.79 |
| 16/32 | built | 100,000 | 11.50 | 1.84 |
| 16/32 | dfs / veb | 100,000 | 13.04 / 12.70 | 2.22 / 2.14 |
| 16/32 | tower-dfs / tower-veb | 100,000 | 8.99 / 9.19 | 1.80 / 1.83 |
| 16/64 (now) | built | 1,000,000 | 20.47 | 8.72 |
| 16/32 | built | 1,000,000 | 16.53 | 6.73 |
| 16/32 | tower-dfs / tower-veb | 1,000,000 | 13.04 / 13.24 | 5.34 / 5.49 |

- Shrinking the internal node to 32 bytes alone gives 14.33 to 11.50 L1 and 2.79 to 1.84 last level (n = 100,000).
  A tower order on top gives another 11.50 to 8.99 L1, and almost nothing more for the last level.
- Depth-first and van Emde Boas order inside a level are worse than the allocation order here; only keeping a cell's
  copies together helps. An 8-byte leaf instead of 16 changes nothing (8.95 against 8.99).
- A 32-byte internal node does not fit the current one (36 bytes). It would fit a tree that is never updated: only
  insert and erase use `parent`, and only the tracer and the invariant check use `level`.

## Compact32 and tower32: 32-byte nodes, and a relayout in tower order

Measured 2026-11-01, same setup as above (`arena` names the pools; seed 1; machine cache model; 20,000 operations of
which the first fifth warm up; plain `g++ -O2`, not the CMake Release build). Both variants pass the same randomized
tests as the baseline (2D and 3D, under ASan and UBSan), including a `relayout()` followed by further inserts and
erases. `tower32` is `compact32` with `relayout()` called once after the build.

Simulated misses per operation (L1 / last level), uniform points and queries:

| operation | n | baseline | compact | compact32 | tower32 |
|---|---|---|---|---|---|
| locate | 100,000 | 20.75 / 4.79 | 14.33 / 2.78 | 11.49 / 1.80 | 9.10 / 1.74 |
| locate | 1,000,000 | 29.21 / 13.28 | 20.41 / 8.71 | 16.50 / 6.72 | 13.16 / 5.41 |
| insert | 100,000 | 25.03 / 9.26 | 17.12 / 5.33 | 13.16 / 2.91 | 10.87 / 2.80 |
| insert | 1,000,000 | 32.83 / 17.22 | 22.76 / 11.27 | 17.83 / 8.16 | 14.43 / 6.73 |
| erase | 100,000 | 23.76 / 8.27 | 20.29 / 5.59 | 17.53 / 2.62 | 14.10 / 2.53 |
| erase | 1,000,000 | 32.27 / 16.77 | 27.85 / 13.83 | 24.43 / 11.11 | 19.95 / 8.83 |
| range | 100,000 | 46.59 / 19.53 | 36.72 / 9.80 | 34.08 / 3.04 | 26.34 / 2.95 |
| range | 1,000,000 | 236.76 / 211.19 | 119.48 / 95.84 | 115.90 / 89.12 | 92.55 / 72.90 |
| nn | 100,000 | 50.17 / 15.01 | 43.13 / 10.00 | 38.60 / 3.39 | 29.85 / 2.85 |
| nn | 1,000,000 | 66.87 / 35.31 | 57.41 / 29.84 | 51.71 / 25.38 | 40.94 / 18.77 |

- `compact32` reproduces the estimate for 16/32 nodes in allocation order (11.50 / 1.84) and `tower32` the estimate
  for the tower order (8.99 / 1.80 at n = 100,000; 13.04 / 5.34 at n = 1,000,000), within 1.5% and 1.3%. The what-if
  estimator therefore predicted the real trees.
- For locate, `tower32` takes 56% fewer L1 misses and 64% fewer last-level misses than the baseline at n = 100,000
  (20.75 to 9.10 and 4.79 to 1.74), and 55% and 59% fewer at n = 1,000,000 (29.21 to 13.16 and 13.28 to 5.41).
- The steps: dropping `parent` and `level` gives 14.33 to 11.49 L1; the tower order gives a further 11.49 to 9.10.
- Placing a new cell in the free half of the block of its copy one level down, when the cell is created, changed
  nothing (11.49 L1 both ways, tried and removed): copies made by one insert are already adjacent, and a copy added by
  a later insert finds the neighbouring slot taken. The gain needs a global order, hence `relayout()`.
- Hardware counters (NullTracer, `g++ -O2`, pinned CPU 0, median of 5, two runs), locate: at n = 100,000 L1d load
  misses 40.5 and 40.7 (baseline), 31.3 and 25.1 (compact), 19.6 and 19.9 (compact32), 20.0 and 20.0 (tower32);
  last-level 8.2 and 8.3, 9.2 and 5.1, 2.0 and 1.9, 1.1 and 0.9; dTLB 5.1, 3.8 and 1.8, 0.1, 0.1. At n = 1,000,000 L1d 67.5, 52.1 and 48.6, 42.7,
  33.6 and 33.0; last-level 19.6 and 20.5, 16.1 and 12.4, 9.7 and 9.5, 4.2 and 3.7. Time per locate at n = 100,000: 746
  and 761 ns (baseline), 511 and 516 (compact32), 393 and 387 (tower32); at n = 1,000,000: 1576 and 1756, 1248 and
  1200, 827 and 681. The `compact` times varied between runs (1540 and 817 ns at n = 100,000), so only the counters of
  that row are firm.
- Limits: one seed, one machine; the layout is measured right after a `relayout()` and before any update; the
  relayout cost itself is not measured; erase can descend from the root of a level to find a parent (extra reads),
  which the numbers above include.

## How fast the tower layout degrades under updates, and what a relayout costs

Measured 2026-11-01 first with a throwaway program, then reproduced with `sqt_bench --mode churn` (for example
`build/sqt_bench --n 100000 --alloc arena --variant compact32,tower32 --mode churn --out ''`; the same figures to
within 0.05 L1 misses; the Results tab draws it). It builds a tree, relays it out for `tower32`, then does
batches of alternating erase and insert so the size stays n, and after each batch traces 20,000 uniform locates with
the machine model, the first fifth warm-up; the erased points are the original ones in random order, the inserted
ones fresh uniform points; one seed. `u` is the number of updates, half erases and half inserts,
so u = 2n has replaced every original point. Locate misses per operation, L1 / last level:

| updates | n = 100,000 `tower32` | n = 100,000 `compact32` | n = 1,000,000 `tower32` | n = 1,000,000 `compact32` |
|---|---|---|---|---|
| 0 | 9.14 / 1.75 | 11.52 / 1.80 | 13.18 / 5.39 | 16.54 / 6.70 |
| 0.1 n | 9.39 / 1.76 | 11.69 / 1.81 | 13.43 / 5.49 | 16.69 / 6.76 |
| 0.25 n | 9.68 / 1.77 | 11.89 / 1.81 | 13.83 / 5.65 | 16.92 / 6.85 |
| 0.5 n | 10.04 / 1.80 | 12.14 / 1.82 | 14.34 / 5.86 | 17.20 / 6.97 |
| 1 n | 10.55 / 1.82 | 12.38 / 1.83 | 15.34 / 6.27 | 17.90 / 7.21 |
| 2 n | 11.56 / 1.87 | 13.01 / 1.86 | 16.24 / 6.81 | 18.21 / 7.53 |
| then `relayout()` again | 9.17 / 1.74 | 9.17 / 1.74 | 13.05 / 5.40 | (not run) |

- The layout degrades gradually, not suddenly. After n updates `tower32` has 1.4 more L1 misses per locate than when
  fresh at n = 100,000 (9.14 to 10.55, +15%) and 2.2 more at n = 1,000,000 (13.18 to 15.34, +16%). Its lead over a
  `compact32` tree that was never relaid out shrinks from 2.4 to 1.8 (n = 100,000) and from 3.4 to 2.6
  (n = 1,000,000), but does not vanish; even after 2n updates it is ahead (11.56 against 13.01).
- `compact32` degrades too (11.52 to 13.01 over 2n updates), so some of the loss is general fragmentation from
  updates and not the tower order alone.
- A second `relayout()` brings the tree back to its fresh figure (9.17 and 13.05), so the loss is layout, not
  structure.
- Cost of `relayout()`, wall time on this machine, `g++ -O2`, not tuned (it keeps a `std::map` of the level-0 leaves
  and an `unordered_map` of the towers): 138 ms for 325,000 nodes (n = 100,000) and 2.2 s for 3.2 million nodes
  (n = 1,000,000), about 430 to 690 ns per node. Relaying out every n updates therefore adds roughly 1.4 us
  (n = 100,000) to 2.2 us (n = 1,000,000) per update; every 4n updates, a quarter of that. A locate takes about 400 to
  800 ns here, so this is a real cost against a single update and should be weighed, not assumed free.
- Limits: one seed; the update mix is erase-insert pairs on uniform points; the relayout's own cache misses (measured in
  the next section) and the
  cost of a relayout running while the tree is in use (it blocks all operations as written) are not measured.

## What `relayout()` costs, with its own cache misses

Measured 2026-11-07 with `sqt_bench --mode relayout --variant tower32 --alloc arena --n 10000,30000,100000,300000,1000000
--repeats 5 --pin 2 --seed S` for S = 1 to 5 (result files `results/archive/archlinux-2026-11-07T00-25-06.json` to `...T00-28-46.json`, label "relayout cost seed
S"). The tree is `compact32` (so the first relayout is the first one), Release build with the NullTracer, uniform 2D
points; times and hardware counters (user space) around the single `relayout()` call, median of 5 repeats per seed,
then mean ± sd over the 5 seeds. Three cases: **fresh** (first relayout of a freshly built tree), **again** (a second
relayout of the same tree, already in tower order) and **churned** (relayout after n updates, as in the update
experiment). The relayout itself is untraced, so there is no simulated figure for it; these are real counters.

| n | nodes | case | ms | ns per node | L1d misses / node | LLC misses / node | dTLB misses / node |
|---|---|---|---|---|---|---|---|
| 10,000 | 32,378 | fresh | 6.4 ± 0.3 | 199 ± 9 | 15.4 ± 0.1 | 0.15 ± 0.05 | 0.01 |
| 10,000 | 32,543 | churned | 6.0 ± 0.1 | 184 ± 3 | 14.5 ± 0.1 | 0.09 ± 0.01 | 0.01 |
| 100,000 | 324,539 | fresh | 129.9 ± 2.1 | 400 ± 7 | 20.8 ± 0.1 | 3.88 ± 0.07 | 0.93 ± 0.02 |
| 100,000 | 323,861 | churned | 121.3 ± 2.3 | 375 ± 7 | 19.6 ± 0.1 | 3.51 ± 0.06 | 0.84 ± 0.01 |
| 100,000 | 324,539 | again | 104.0 ± 2.2 | 320 ± 6 | 15.7 ± 0.1 | 2.48 ± 0.05 | 0.53 ± 0.01 |
| 1,000,000 | 3,245,128 | fresh | 2282 ± 15 | 703 ± 4 | 29.5 ± 0.2 | 8.64 ± 0.05 | 5.06 ± 0.09 |
| 1,000,000 | 3,245,366 | churned | 2024 ± 12 | 624 ± 4 | 26.6 ± 0.2 | 7.34 ± 0.03 | 3.82 ± 0.02 |
| 1,000,000 | 3,245,128 | again | 1622 ± 8 | 500 ± 2 | 19.8 ± 0.2 | 5.04 ± 0.05 | 1.95 ± 0.02 |

(30,000 and 300,000 points are in the result files: 261 and 570 ns per node for the first relayout.)

- The cost per node is not constant. It grows from about 200 ns (n = 10,000) to 700 ns (n = 1,000,000), and it grows
  with the relayout's own misses: L1 15 to 30, last-level 0.15 to 8.6 and dTLB 0.01 to 5 per node. The relayout does
  random lookups (a `std::map` of the level-0 leaves and an `unordered_map` of the towers), so it is itself a
  pointer-chasing program and is slowed by the cache in the same way as a baseline search. Total time grows faster
  than n log n over this range for that reason.
- A relayout of a tree already in tower order is 11% to 29% cheaper, and one after n updates is 6% to 11% cheaper
  than the first (fresh) one, because their input is less scattered.
- The 138 ms and 2.2 s in the section above are consistent (130 and 2282 ms here).
- Limits: one machine, uniform points, `relayout()` not tuned; it blocks every operation while it runs.

## How often to relayout: the amortized cost

Measured 2026-11-09 with `sqt_bench --mode amortize --variant tower32 --alloc arena --n N --pin 2 --seed S` for
N = 10,000, 100,000, 1,000,000 and S = 1 to 5 (15 result files, label "amortize seed S"). Release build, NullTracer,
uniform 2D points, hardware counters, mean over the 5 seeds. The tree is compact32. It does 4n updates (erase a random
stored point, insert a fresh one) and is relaid out every `period * n` updates (`once` = only after the build, `off` =
never, i.e. compact32). Every n / 4 updates, 20,000 locates are timed; "locate" is the mean over these checkpoints.
Update time excludes the relayouts. Wall time on a laptop with other programs running: the standard deviation is
about 5% at n = 1,000,000 but 10% to 25% at 100,000 and below, so read the small sizes as a trend only.

n = 1,000,000 (ns, mean of 5 seeds; ± is the sd over seeds):

| period | update | relayout per update | locate | L1 / locate | LLC / locate | longest relayout |
|---|---|---|---|---|---|---|
| off | 1818 ± 64 | 0 | 1307 ± 43 | 46.0 | 10.8 | none |
| once | 1549 ± 261 | 580 ± 16 | 1059 ± 128 | 40.6 | 7.4 | 2.3 s |
| 4n | 1426 ± 58 | 553 ± 29 | 999 ± 59 | 40.4 | 7.1 | 2.2 s |
| 2n | 1297 ± 47 | 1058 ± 39 | 894 ± 42 | 38.2 | 6.1 | 2.2 s |
| n | 1193 ± 19 | 2021 ± 86 | 816 ± 13 | 36.4 | 5.3 | 2.3 s |
| n/2 | 1163 ± 59 | 3916 ± 212 | 792 ± 49 | 35.4 | 4.8 | 2.4 s |
| n/4 | 1115 ± 75 | 7314 ± 473 | 758 ± 60 | 34.8 | 4.5 | 2.4 s |

Cost per update in ns when the workload does k locates per update (update + relayout share + k * locate), n = 1,000,000:

| k | off | once | 4n | 2n | n | n/2 | n/4 | best |
|---|---|---|---|---|---|---|---|---|
| 0 | 1818 | 2129 | 1979 | 2355 | 3214 | 5079 | 8429 | off |
| 1 | 3125 | 3188 | 2978 | 3249 | 4029 | 5871 | 9187 | 4n |
| 3 | 5739 | 5307 | 4976 | 5038 | 5660 | 7454 | 10703 | 4n |
| 10 | 14886 | 12720 | 11968 | 11297 | 11370 | 12995 | 16009 | 2n |
| 100 | 132497 | 108035 | 101865 | 91767 | 84777 | 84237 | 84227 | n/4 |

- **Rebuilding pays only when searches are frequent.** With no searches (k = 0) never rebuilding is cheapest. From about
  one locate per update a rare rebuild (every 4n) pays off, and the best period gets shorter as searches get more
  frequent: 2n at k = 10, n/4 at k = 100, where the cost per update is 36% below never rebuilding. At n = 100,000 the
  same pattern holds with a smaller gain (best period 4n at k = 3 to 10, n at k = 100, 15% below `off`); at n = 10,000
  rebuilding does not pay unless k is about 100 (4n, 4% below).
- **Updates get faster too.** An update starts with a search, so a better layout also cuts update time: 1115 ns at
  n/4 against 1818 ns for `off` at n = 1,000,000.
- **The layout wears slowly.** A tree laid out once is 19% faster to search than one never laid out (1059 against
  1307 ns), and one relaid out every n/4 updates is 42% faster (758 ns); the last-level misses fall from 10.8 to 4.5
  per locate.
- **The cost of one rebuild per update is not constant.** At period n it is about 0.7 us (n = 10,000), 1.3 us
  (100,000) and 2.0 us (1,000,000). log2 n only grows 1.5 times over this range, but the cost grew 2.9 times, because the
  relayout itself slows down as the tree outgrows the cache (previous section). So the amortized cost per update is
  O(log n) in the number of steps, but the constant depends on the cache.
- **The pause is real.** The update that triggers a relayout waits 2.2 to 2.4 s at n = 1,000,000 (150 to 200 ms at
  100,000). That is an average-cost result and not a worst-case one.
- Limits: one machine; uniform points; locate-and-update mix only; times are noisy at the small sizes; the relayout is
  the untuned map-based one (see "What `relayout()` costs").

## Building the tower layout in one pass

`Compact32Impl::bulk_build(points)` (`compact32_quadtree.hpp`) builds the tower32 tree from a point set directly:
sort the points in Morton order, build each skip level's compressed quadtree from the sorted points that reach it,
link every cell to its copy one level down by walking two levels together, and write the nodes in tower order. For
distinct points and the same seed it gives exactly the tree that inserting the points in order and then calling
`relayout()` gives, node for node and reference for reference (a test checks this on all four distributions, in 2D and
3D, under the address and undefined-behaviour sanitizers). `rebuild()` is `bulk_build` of the tree's own points.

Measured 2026-11-09 with `sqt_bench --mode build --variant tower32 --alloc arena --n 10000,30000,100000,300000,1000000
--repeats 5 --pin 2 --seed S`, S = 1 to 5 (files labelled "build seed S"). Wall time in ms, Release build, mean ± sd over
the 5 seeds (each the median of 5 repeats), uniform 2D points:

| n | insert one by one | then `relayout()` | `bulk_build` | bulk / relayout | bulk / insert |
|---|---|---|---|---|---|
| 10,000 | 3.0 ± 0.3 | 7.3 ± 0.9 | 2.7 ± 0.3 | 0.37 | 0.9 |
| 30,000 | 10.2 ± 0.6 | 25.3 ± 1.3 | 7.7 ± 0.1 | 0.31 | 0.75 |
| 100,000 | 45.5 ± 2.0 | 126.8 ± 1.7 | 26.2 ± 0.2 | 0.21 | 0.58 |
| 300,000 | 202.7 ± 6.1 | 506.5 ± 5.9 | 87.2 ± 0.8 | 0.17 | 0.43 |
| 1,000,000 | 1007.5 ± 9.4 | 2107.3 ± 16.8 | 317.9 ± 3.4 | 0.15 | 0.32 |

- The bulk build is 2.7 to 6.6 times faster than a relayout and 1.1 to 3.2 times faster than the inserts alone, so
  building the finished tower tree from the points costs less than building the plain tree. It costs about 260 to
  320 ns per point at every size, whereas the relayout grows from 730 to 2100 ns per point: it has no map lookups,
  only a sort and sequential passes over arrays.
- It needs the points in memory (the tree's own are collected by a walk of level 0) and about 100 to 150 bytes per
  node of temporary arrays while it runs.
- Limits: one machine, uniform points, untuned; the sort is `std::sort` on 64-bit Morton keys for 2D and a comparison
  sort for other dimensions.

## Rebuilding with `bulk_build` instead of `relayout()`

Measured 2026-11-09 with `sqt_bench --mode amortize --variant tower32 --alloc arena --n N --period 0.25,0.25b,0.5,0.5b,...
--pin 3 --seed S` (files labelled "amortize-pair seed S"; N = 100,000 with S = 1 to 5 and N = 1,000,000 with S = 1 to 3).
Same experiment as the previous section, but each period is run twice, back to back, once rebuilding with
`relayout()` and once (`b`) with `rebuild()`, i.e. `bulk_build` of the tree's own points, so both see the same load on
the machine. The laptop was busy with other programs (a first run of the `b` periods alone, on a quieter machine for
one mode and a busier one for the other, gave misleading differences and is not used), so the figures are medians over
the seeds, in ns.

n = 100,000 (median of 5 seeds):

| period | rebuild per update: relayout / bulk | update: relayout / bulk | locate: relayout / bulk | longest pause: relayout / bulk |
|---|---|---|---|---|
| n/4 | 5085 / 945 | 693 / 721 | 422 / 436 | 157 / 28 ms |
| n/2 | 2643 / 477 | 751 / 753 | 481 / 478 | 156 / 26 ms |
| n | 1422 / 255 | 769 / 755 | 464 / 480 | 161 / 27 ms |
| 2n | 718 / 124 | 838 / 801 | 491 / 489 | 149 / 26 ms |
| 4n | 373 / 65 | 862 / 836 | 526 / 497 | 149 / 26 ms |
| never | 0 | 965 | 586 | none |

n = 1,000,000 (median of 3 seeds): rebuild per update 8256 / 1136 (n/4), 2317 / 288 (n), 619 / 78 (4n); longest pause
2.5 to 2.8 s with `relayout()` and 0.31 to 0.35 s with `bulk_build`; update and locate times equal within 3% except
locate at n/4 and n (931 / 940, 905 / 911 ns) and never rebuilding (2020 update, 1474 locate).

- **The result of a bulk rebuild is as good as a relayout.** Search and update times after the two are within noise (at
  most 6%), as expected, since the layout is the same.
- **A bulk rebuild is 5 to 8 times cheaper**, and its longest pause is 5.6 times shorter (28 against 157 ms at
  n = 100,000) to 8 times shorter (0.31 against 2.5 s at n = 1,000,000).
- **Consequence for how often to rebuild.** Cost per update with k locates per update, best period, against never
  rebuilding: at n = 1,000,000 the bulk rebuild wins at every k, from 23% cheaper at k = 0 to 38% cheaper at k = 100
  (best period n for all of them); at n = 100,000 it is 7% cheaper at k = 0, 15% at k = 10 and 24% at k = 100. With
  `relayout()` the same comparison only won from about k = 1 at 1,000,000 points and not at k = 0.
- **Rebuilding draws fresh skip heights**, so the tree is a different random tree afterwards with the same points.
- Limits: one machine, uniform points, noisy wall times; the 1,000,000-point figures use 3 seeds.

## Against a kd-tree (nanoflann), 100,000 points

Measured 2026-11-09 with `sqt_bench --mode kd --variant tower32 --alloc arena --n 100000 --dist D --query-mode Q --pin 3
--seed S` for the four distributions, Q = `data` (queries at stored points) and `uniform`, S = 1 and 2 (files labelled
"kd3 Q seed S"; a third seed was stopped after two runs and is not used). The skip quadtree is tower32 built with
`bulk_build`; the kd-tree is nanoflann (version macro 2.0.1, an upstream snapshot after the tag; see its README) (`backend/third_party/nanoflann`, BSD), single-threaded static
`KDTreeSingleIndexAdaptor`, L2, leaf size 10, with coordinates stored as doubles. Both are untraced, Release build, CPU
pinned, wall time and hardware counters around each batch (median of 3 passes after a warm-up; medians over the 2 seeds
below). The laptop was busy with other programs, so treat a ratio within about 20% of 1 as a tie. Exact queries
(eps = 0 for ours) return the same number of points as the kd-tree on all 50 sampled queries of every scenario (0
mismatches in 16 runs). Boxes have side s (fraction of the domain) and aspect ratio a (width / height, axis-aligned);
balls have diameter s; both are centred at a query point. Ours is the box query `approx_range`, the ball query
`approx_range_ball` and, last column, the paper's critical-square search.

Time of the skip quadtree divided by time of the kd-tree (above 1: the kd-tree is faster):

| data, queries | locate | nearest | box .001 | box .01 | box .1 | box .01, a = 100 | box .1, a = 100 | ball .01 | ball .1 | critical squares .1 |
|---|---|---|---|---|---|---|---|---|---|---|
| uniform, stored | 1.26 | 3.00 | 1.91 | 1.63 | 2.18 | 1.18 | 1.56 | 2.53 | 2.95 | 9.60 |
| uniform, uniform | 1.33 | 3.33 | 1.47 | 1.58 | 2.16 | 1.52 | 1.58 | 2.40 | 2.87 | 9.35 |
| clustered, stored | 1.04 | 2.17 | 1.46 | 1.33 | 2.18 | 1.59 | 2.19 | 2.65 | 2.77 | 3.27 |
| clustered, uniform | 1.08 | 5.62 | 2.34 | 1.97 | 2.21 | 1.50 | 2.09 | 2.76 | 2.74 | 4.13 |
| diagonal, stored | 1.12 | 2.46 | 1.67 | 2.32 | 2.11 | 1.72 | 2.27 | 2.98 | 2.93 | 3.25 |
| diagonal, uniform | 1.02 | 3.93 | 2.13 | 1.87 | 2.47 | 1.63 | 2.27 | 1.70 | 2.75 | 3.60 |
| nested, stored | 0.66 | 1.66 | 2.40 | 2.39 | 2.32 | 2.34 | 2.31 | 2.85 | 2.89 | 2.99 |
| nested, uniform | 0.65 | 3.21 | 1.76 | 1.56 | 2.21 | 1.42 | 1.65 | 2.87 | 2.73 | 8.58 |

- **The kd-tree is faster for almost every static query**: nearest neighbour 1.7 to 5.6 times, balls about 2.7 times,
  boxes 1.2 to 2.5 times. Our paper-style search (critical squares) is 3 to 10 times slower than the kd-tree. Exact
  lookup of a stored point is a tie (0.65 to 1.33), and ours is faster on the `nested` data (heavy clusters).
- **Cache misses go the other way on large queries.** For queries with about 750 to 70,000 results (side or diameter
  .1), ours has 33% to 43% fewer L1 misses on every distribution, for example 8,234 against 14,397 for a ball of diameter
  .1 on clustered data, and up to 74% fewer last-level misses on boxes (84 against 321, clustered). It is still 2 to 3
  times slower: about 21 ns per reported point against 10 ns for the kd-tree (clustered, box .1). So at this size the
  time is not decided by misses. The next section finds where it goes: mispredicted branches in the reporting walk.
- **The aspect-ratio hypothesis is not supported.** I expected the kd-tree to do worse on boxes with a square shape and
  dense results, because its cells can be long and thin while the quadtree's are square. In time it did not: with a = 1
  the kd-tree is faster by 1.3 to 2.4 times on every data set, clustered included. Going from a = 1 to a = 100 changes
  the ratio by less than the noise on three of the four data sets (e.g. box .1: 2.18 to 1.56 on uniform data, 2.18 to
  2.19 on clustered, 2.32 to 2.31 on nested); the only clear trend is that thin boxes are somewhat less bad for us on
  uniform data and on the diagonal. Only boxes along an axis were tested, not rotated ones.
- **Updates and the tree after updates** (n erase-insert pairs, against nanoflann's logarithmic forest; its newer
  incremental adaptor took 161 us per update at 80,000 points in my use and is not used): the kd-tree takes 388 to 615 ns
  per update against 784 to 1111 ns for ours (about 2 times as fast). After the updates, ours (not rebuilt) answers
  nearest-neighbour queries at stored points in 0.41 to 0.70 times the forest's time; at uniform query points it is
  0.99 to 1.28 times.
- **Build and memory.** Building from the point set takes 14 to 18 ms for the kd-tree and 29 ms for `bulk_build`
  (1.6 to 2.1 times), and `rebuild()` of an existing tree takes 26 to 28 ms. Ours uses 56 bytes per point against 21
  for the kd-tree's index plus the points it indexes (16 bytes per point as doubles, 8 as integers).
- **What I would conclude.** On this machine and at this size the kd-tree is the faster structure for static
  queries and for updates, by about 1.5 to 3 times. The skip quadtree is competitive on exact lookup and on nearest
  neighbour after updates, and it touches clearly fewer cache lines on large range queries, but that does not yet turn
  into time. The cache advantage may matter more at sizes where both structures exceed the last-level cache (not tested here).
- Limits: n = 100,000 only; 2 seeds; 2D; uniform, clustered, diagonal and nested generators; axis-aligned boxes only;
  a noisy laptop; the kd-tree stores doubles; one leaf size; the nearest-neighbour query of ours is the simplified one
  (the paper's version has none).

## Why large range queries were slow: mispredicted branches

Measured 2026-11-09 on the same machine with small programs (not saved in `results/`) that count branch mispredictions,
instructions and cycles with `perf_event_open` around the queries, at n = 100,000, tower32 built with `bulk_build`,
pinned to one CPU, best or median of repeated runs.

**What the time was.** For a clustered box of side .1 (9,250 results) counting the points took 17.5 ns per result for
the skip quadtree against 6.1 for the kd-tree, and listing them 19.8 against 6.9. Listing was not the difference:
counting alone showed the same gap. Both executed about 37 instructions per result, so the quadtree was not doing more
work. It needed 60 cycles per result against 25 for the kd-tree, and had 1.44 branch mispredictions per result against
0.23.

**Where.** Nearly all of the time is in `report_all`, the walk over a subtree that lies wholly inside the query
(clustered, side .1: about 49 such subtrees of 116 nodes per query, against 89 nodes visited by the part that decides
which cells are inside). The walk tested for every child whether it was empty, a leaf or a node. In a compressed
quadtree that is random from one child to the next, so the branch was mispredicted about once per result. The walk
was not scattered in memory: the visit order is forward through the nodes in 75% of steps within 2 nodes and in 99.6%
within 8, and a sequential scan of the node pool costs 0.5 ns per slot. The same walk on a tree of 3,000 points runs at 2 ns
per leaf because the predictor memorises the repeated pattern; at 10,000 points and more it cannot, and the time
jumps to 10 to 17 ns per leaf.

**The change.** `report_all` is now iterative and classifies the four children with arithmetic on the top bit of the
reference (a leaf and "empty" have it set, a node does not): the node goes on a stack and the leaf into a buffer, both
written unconditionally and counted only when real. Mispredictions fall from 1.44 to 0.03 per result and the counting
walk from 17.5 to 10.0 ns per result; listing falls from 19.8 to 12.6. The tests pass. Results are listed in another
order than before (sets are equal). Re-run with `--mode kd`, labels "kd4 Q seed S", 2 seeds, 4 distributions, 2 query
modes. Time of the skip quadtree divided by the kd-tree's, for the large queries, range over the 8 data and query
combinations (box and ball with eps = 0):

| query | before | after |
|---|---|---|
| box .1 and box .1, a = 100 | 1.56 to 2.33 (clustered 2.18 to 2.30) | 1.49 to 1.83 |
| ball .1 | 2.74 to 2.95 | 1.94 to 2.61 |

- **The gap shrank by about a third but did not close.** A counting walk still takes 36 cycles per result against 20
  for the kd-tree: what remains is a chain of dependent loads and stores (pop a node, load its four children, push)
  at about one instruction per cycle, where the kd-tree scans a bucket in a loop the CPU can overlap. Prefetching a
  node's children before using them did not help (13.9 against 13.6 ns per leaf), and neither did the iterative walk
  alone without removing the branches (the mispredictions had to go).
- **What this says about the cache.** The simulator counts misses and ranks the layouts correctly, but on a walk like
  this the time is set by branch behaviour and the dependency chain, not by the misses. That explains why ours could
  have 33% to 43% fewer L1 misses and still be slower.
- **Not done:** the ball query's own boundary walk (`ball_visit`), where the ball is not wholly inside a cell, was
  not changed; neither were the other variants (`baseline`, `compact`), whose walks keep the branches. The remaining
  chain of dependent loads is removed for large cells in the next section.

## Reporting a whole cell as one run of the Morton order

Measured 2026-11-09 like the section above (labels "kd5 Q seed S" for the kd-tree comparison and "walk scan seed S" for
`--mode walk`; 2 seeds, 4 distributions, n = 100,000, `kScanMin` = 8). After the branch-free walk, what remained was a
chain of dependent loads over the nodes of a subtree. A subtree's leaves are not contiguous in the node pools (the tower
order interleaves the levels), but the points under a cell are one run of the Morton order. `bulk_build` therefore keeps
the level-0 points in Morton order together with their 64-bit keys (`scan_pts_`, `scan_keys_`). A cell lying wholly
inside a query is then two binary searches: counting is the difference of the two positions, listing is a copy of the
run. The arrays exist only for D = 2 on untraced trees (a traced tree must report the node reads), cost 16 bytes per point
more (72 against 56 bytes per point), and a lot of updates drop them (see "Updates and the sorted points"), so a tree that has been updated
walks again until the next `rebuild()`. Cells that would hold fewer than 8 points if the points were spread evenly over
the domain still use the walk, because two binary searches cost more than walking a small subtree (with no threshold the
box of side .01 on uniform data got 20% slower).

Per reported point (`--mode walk`, clustered data, queries at stored points): box of side .1 (9,300 results) 9.9 ns when
counting and 12.7 when listing before, 1.6 and about 3 after; side .01 (485 results) unchanged at about 21 ns; whole-domain
box 0.3 ns. Time of the skip quadtree divided by the kd-tree's (below 1: ours is faster), box of side .1 and ball of
diameter .1, "before" being the first comparison:

| data, queries | box .1 before | box .1 now | ball .1 before | ball .1 now | results (box / ball) |
|---|---|---|---|---|---|
| uniform, stored | 2.18 | 1.29 | 2.95 | 2.10 | 953 / 753 |
| uniform, uniform | 2.16 | 1.38 | 2.87 | 0.84 | 950 / 751 |
| clustered, stored | 2.18 | **0.25** | 2.77 | **0.44** | 8,795 / 8,274 |
| clustered, uniform | 2.21 | 0.78 | 2.74 | 1.17 | 977 / 805 |
| diagonal, stored | 2.11 | **0.35** | 2.93 | **0.60** | 9,652 / 6,949 |
| diagonal, uniform | 2.47 | 0.67 | 2.75 | 0.96 | 942 / 744 |
| nested, stored | 2.32 | **0.06** | 2.89 | **0.08** | 71,555 / 69,951 |
| nested, uniform | 2.21 | 1.01 | 2.73 | 1.43 | 311 / 304 |

- **Dense results are now faster than the kd-tree**, as hypothesised at the start, but for a different reason than the
  aspect ratio: ours answers a whole cell without visiting its points, while nanoflann's box search tests every point
  of every bucket it reaches (`findWithinBox` has no "wholly inside" shortcut). On the clustered, diagonal and nested
  data with queries at stored points (hundreds to tens of thousands of results) ours takes 0.06 to 0.6 times the
  kd-tree's time (nested: 34 us against 548 us for 71,555 results). Queries that return a few hundred points or fewer
  are still 0.7 to 1.4 times or more, because the boundary of the query dominates.
- **Scope of the comparison.** The kd-tree is nanoflann (version macro 2.0.1, a post-tag upstream snapshot) as shipped (leaf size 10, its own `findWithinBox`); we
  did not write a kd-tree of our own or give it a "wholly inside" shortcut. A kd-tree whose points sit in tree order
  could count and copy a wholly-inside subtree the same way, so the result reads as "faster than nanoflann's box
  search", not "faster than any kd-tree". Making the baseline equally optimised is out of scope: the aim is to find
  what nanoflann's search does that ours can improve on, and this is one such thing.
- **The price.** The arrays need an untraced D = 2 tree, 16 more bytes per point, and a rebuild after updates (the
  one-pass `rebuild()` takes about 26 ms at 100,000 points). Updates are kept beside the arrays until there are more
  than n/64 of them (next section).
- **Small and medium queries, locate, nearest neighbour and updates are unchanged.** The critical-square search keeps
  its 2 to 15 times gap on small queries (its cost is in the search for critical squares, not in reporting). Exact
  results agree with the kd-tree (0 mismatches in 16 runs).
- Correctness: the tests compare the bulk tree's box, ball and critical-square answers (counts and point sets, with
  and without listing) with the insert-built tree's, and exact boxes with a brute-force count after updates and a
  rebuild; a deliberately wrong count makes them fail. They also pass under the address and undefined-behaviour
  sanitizers.
- Limits: n = 100,000; 2 seeds; 2D; axis-aligned boxes; a noisy laptop; the arrays are dropped after
  n/64 updates, so this applies to a tree that is built, or rebuilt, and then queried with few updates in between.

## The comparison at 1,000,000 points

Everything above is at n = 100,000, where the quadtree (about 7 MB) and the kd-tree both nearly fit in the last-level
cache. `--mode kd` at n = 1,000,000 (leaf sizes 10 and 20, both query modes, 4 distributions, 2 seeds; 16 files
labelled "kd1m L Q seed S"), time of ours over the kd-tree's, geometric mean over the queries of a group, median of
2 seeds (below 1 is faster for ours; 0 mismatches in all exact queries):

| queries | group | leaf 10 | leaf 20 |
|---|---|---|---|
| data | nearest neighbour | 1.51 | 1.64 |
| data | box | 0.34 | 0.43 |
| data | ball | 0.40 | 0.49 |
| data | locate | 0.74 | 0.77 |
| uniform | nearest neighbour | 3.58 | 3.27 |
| uniform | box | 0.65 | 0.66 |
| uniform | ball | 0.73 | 0.79 |
| uniform | locate | 0.87 | 0.79 |

- **The picture changes with size.** At 100,000 points, with the tuned leaf, boxes and balls were 1.3 to 2.3 times
  slower than the kd-tree on average (1.3 and 1.5 times with queries at stored points, 1.5 and 2.3 with random ones). At 1,000,000 they are faster on average: 0.43
  and 0.49 times its time (data) and 0.66 and 0.79 (uniform). The kd-tree's search misses the cache more as the
  data outgrows it; ours misses less.
- **Dense queries are 12 to 23 times faster.** Side-0.1 boxes at stored points, leaf 20: clustered 125 us against
  2,045 us, diagonal 187 us against 2,304 us, nested 669 us against 15,641 us. Even on uniform data (side 0.1,
  about 10,000 results: 66 us against 243 us) ours wins; at side 0.01 the two tie (5.4 us each).
- **Nearest neighbour is still slower**, 1.5 to 3.6 times, as at 100,000. The quadtree wins locate (0.74 to 0.87).
- The kd-tree is still nanoflann as shipped with its leaf size tuned, and the dense-query part of the gain is still the
  whole-cell shortcut that nanoflann's box search lacks (see "Scope of the comparison"). I have not separated how much
  of the average gain at this size comes from that shortcut and how much from fewer cache misses; counters from
  `--mode hw` on the two trees would show it.

## Updates and the sorted points

The first version of the sorted arrays was dropped by the first `insert` or `erase`, so one update undid the gain
for every later query. Now the updates are kept beside the arrays: an erased array point goes into a sorted list of
indices (`dead_`), an inserted point into a small sorted array of keys and points. A whole-cell answer then takes the
run of the arrays, subtracts the erased indices inside it (one binary search) and adds the inserted points inside
the key range (one more). Erasing a point that was inserted since, or inserting an erased one again, just undoes the
entry. When there are more than max(256, n/64) entries the arrays are dropped, as before, and `rebuild()` makes them
again. The tests compare exact boxes (counts and lists) with a brute force every 20 of 400 random updates, through
re-inserts, erases of recent inserts and the overflow; with the subtraction removed they fail.

`--mode mixed` runs rounds of u erase-insert pairs followed by one box query that lists its points (queries at live
points, n = 100,000, 4 distributions, 2 seeds; labels "mixed seed S"), with a rebuild every R pairs or never. "Never"
means the arrays are dropped by the overflow after 1,562 pairs. Microseconds per round, all costs included, side-0.1
boxes (9,000 results on clustered, 70,000 on nested), median of 2 seeds:

| data | pairs per query | never rebuild | rebuild every 100 | every 1,000 |
|---|---|---|---|---|
| nested | 1 | 586 | 255 | 250 |
| nested | 10 | 1,089 | 2,231 | 475 |
| nested | 100 | 1,259 | 21,977 | 2,626 |
| clustered | 1 | 76 | 242 | 63 |
| clustered | 10 | 139 | 2,239 | 281 |
| clustered | 100 | 296 | 22,231 | 2,435 |

- **The arrays now survive updates.** The query itself takes 36 us (nested, 70,000 results) with up to 100 updates
  since the build, against 590 us from the walk; it grows with the number of entries (225 us at 1,000, because each
  of the thousands of whole cells in a query does its own two searches). An update costs about 0.5 us more while the
  entries last (roughly a third, noisy).
- **A rebuild rarely pays.** It costs 22 ms (220 ns per point), the same as the build. It earns that back only if the
  queries between two rebuilds save more than that: on nested data each query saves 350 to 550 us, so it pays up to
  about 10 pairs per query; on clustered data each saves 20 to 100 us and it pays only at about one pair per query.
  Beyond that "never rebuild", which lets the overflow drop the arrays, is best. Small boxes (side 0.01) and uniform
  data gain nothing from the arrays at all.
- So the sorted points are for a tree that is built, queried a lot and updated rarely or in bursts of up to n/64.
  Cheaper maintenance (merging the entries into the arrays in one pass instead of rebuilding the tree) is not tried.

## Small queries: a branch-free boundary walk did not help

The boundary walk of a box or ball query (`range_visit`, `ball_visit`) is where most of the remaining mispredicted
branches are (about 70% of them in a callgrind profile of the walk benchmark, against 10% in `report_all`). I wrote
a branch-free version for untraced D = 2 trees: quadrants that miss the query become empty children by arithmetic,
children are sorted into leaves and nodes with the top-bit test, and the leaves are tested without a branch. It
cut the mispredictions of a box with about one result from 12.1 to 8.3 per query (uniform) and from 6.3 to 3.4 per
result (clustered), and the tests passed. The time did not move: in 3 interleaved runs of old and new binaries, a
side-0.001 listing took 394 to 747 ns before and 379 to 423 ns after on uniform data, and 156 to 192 against 161 to
170 ns on clustered, within the noise of the machine, and the 80-run kd comparison shows no change over all box and
ball sizes once nearest neighbour is used as a control for machine drift. So the cost of a small query is not the
branches of the boundary walk; it is the descent to the query (`locate_all`, a chain of dependent loads through the
skip levels), which is what the earlier sections already measure as misses. The change was not kept.

## Tuning the kd-tree's leaf size

The comparisons above used nanoflann's default leaf size of 10. Leaf size is the one parameter the library exposes, so
tuning it is a fair use of the baseline (its search code stays as shipped). `--kd-leaf N` sets it in `--mode kd`;
the sweep is 5, 10, 20, 40 and 80, 4 distributions, queries at stored points (`data`) and at random points
(`uniform`), 2 seeds, n = 100,000 (80 runs, labels "kdleaf L Q seed S"). Median of the 2 seeds, geometric mean over the
queries of a group, kd-tree time relative to leaf size 10 (below 1 is faster):

| queries | group | leaf 5 | 10 | 20 | 40 | 80 |
|---|---|---|---|---|---|---|
| data | nearest neighbour | 1.12 | 1 | 0.74 | 0.76 | 0.86 |
| data | box | 1.27 | 1 | 0.63 | 0.62 | 0.69 |
| data | ball | 1.46 | 1 | 0.68 | 0.64 | 0.66 |
| uniform | nearest neighbour | 1.04 | 1 | 1.02 | 1.26 | 1.50 |
| uniform | box | 1.11 | 1 | 0.97 | 1.10 | 1.25 |
| uniform | ball | 1.26 | 1 | 0.93 | 1.07 | 1.15 |

- **Leaf size matters.** With queries at stored points a leaf of 20 to 40 is 25% to 40% faster than the default; with
  random queries 10 to 20 is best and larger leaves are slower. There is no single best value, so the best common
  value for both is 20.
- **What it does to the comparison** (our time over the kd-tree's, geometric mean, eps 0 for ours; below 1 means ours
  is faster). Queries at stored points, leaf 10 and leaf 20: nearest neighbour 1.69 and 2.28, box 0.80 and 1.26, ball
  1.02 and 1.49, locate 0.68 and 0.94. Random queries, leaf 10 and leaf 20: nearest neighbour 4.96 and 4.84, box
  1.46 and 1.50, ball 2.10 and 2.25, locate 0.89 and 0.95.
- **The dense-query win survives, the medium one does not.** For the largest boxes (side 0.1, queries at stored points,
  leaf 20) ours is 3 times faster on clustered (17 us against 53 us), 2.4 times on diagonal and 13 times on nested
  (33 us against 410 us). On boxes with a few hundred results the kd-tree at leaf 20 to 40 is as fast or faster
  (clustered side 0.01: 11 us against 6 us).
- From here on the kd-tree is quoted at leaf size 20 and the untuned size 10 is given beside it.

## Range queries: the box, the paper's ball, and the paper's critical-square search

Measured 2026-11-02 with a throwaway program (not in the repository; it builds the baseline tree with a
`RecordingTracer`, traces the queries and replays them with `simulate`), baseline tree, `arena` allocator, uniform
2D points and uniform query centres, machine cache model (L1 48 KiB 12-way, L2 512 KiB 8-way, L3 4 MiB 16-way,
64-byte lines), eps = 0.1, plain `g++ -O2`, first fifth of the queries as warm-up. Three seeds at n = 100,000, two at
n = 1,000,000; the figures are means over the seeds. The number of queries depends on the radius so that the trace
stays small: 20,000 (radius 0.05% of the domain side), 5,000 (0.5%) and 300 (5%). Misses per query, L1 / L3:

| n | radius | `approx_range` (box) | `approx_range_ball` | `approx_range_ball_critical` | points reported (box / ball) |
|---|---|---|---|---|---|
| 100,000 | 0.05% | 21.5 / 5.4 | 21.4 / 5.4 | 26.4 / 7.5 | 0.1 / 0.1 |
| 100,000 | 0.5% | 46.8 / 21.0 | 43.0 / 18.7 | 93.7 / 49.2 | 10.6 / 7.9 |
| 100,000 | 5% | 1,882 / 1,098 | 1,385 / 808 | 1,886 / 1,259 | 1,143 / 812 |
| 1,000,000 | 0.05% | 32.7 / 17.1 | 32.3 / 16.7 | 48.5 / 30.5 | 1.0 / 0.8 |
| 1,000,000 | 0.5% | 237 / 211 | 194 / 170 | 372 / 336 | 115 / 81 |
| 1,000,000 | 5% | 18,509 / 17,771 | 13,408 / 12,845 | 14,419 / 13,793 | 11,417 / 8,248 |

The box is the square of half-side r around the centre, so it covers about 1.27 times the area of the ball and
reports more points; that, not the search, is why it costs more than the ball.

- `approx_range_ball` and `approx_range_ball_critical` return the same points. The second follows the paper's
  search over the skip levels; it has more L1 misses than the first in every case: 20% to 80% more for small
  queries, about 2 times more at radius 0.5%, 7% to 36% more at radius 5%. The node-field accesses show the same
  (for example 97 against 82 at n = 100,000 and the smallest radius).
- A likely reason, not tested: the search reads the children of every stabbing cell on every skip level, while the
  simpler one makes one short descent and one walk of level 0. At these sizes, on a grid where no level is deeper
  than 32, this outweighs the saving; the paper's bound O(eps^(1-d) log n + k) is asymptotic.
- Limits: baseline tree only; one machine and a few seeds; the marks of the critical-square search are kept in
  tables local to the query, which the tracer does not count, so its real cost is somewhat higher; simulated
  misses, no hardware counters. The table above is the baseline; the next section has the other trees.

### The same queries on compact, compact32 and tower32

Measured 2026-11-02 the same way (throwaway program, same queries, seeds and cache model), after `approx_range_ball`
and `approx_range_ball_critical` were ported to `compact`, `compact32` and `tower32` (`tower32` laid out with
`relayout()` after the build; the three have the same tests as the baseline, under ASan and UBSan). L1 / L3 misses
per query, means over the seeds (three at n = 100,000, two at n = 1,000,000):

| n | radius | query | baseline | compact | compact32 | tower32 |
|---|---|---|---|---|---|---|
| 100,000 | 0.05% | box | 21.5 / 5.4 | 16.0 / 3.6 | 13.2 / 2.1 | 10.4 / 2.0 |
| 100,000 | 0.05% | ball | 21.4 / 5.4 | 15.9 / 3.6 | 13.1 / 2.1 | 10.3 / 2.0 |
| 100,000 | 0.05% | critical squares | 26.4 / 7.5 | 18.8 / 4.1 | 15.2 / 2.1 | 11.6 / 2.1 |
| 100,000 | 0.50% | box | 46.8 / 21.0 | 36.8 / 13.1 | 34.1 / 8.8 | 26.4 / 8.5 |
| 100,000 | 0.50% | ball | 43.0 / 18.8 | 36.9 / 13.4 | 34.2 / 8.8 | 25.6 / 8.5 |
| 100,000 | 0.50% | critical squares | 93.7 / 49.2 | 66.8 / 24.9 | 55.1 / 11.1 | 37.9 / 10.0 |
| 100,000 | 5.00% | box | 1,882 / 1,098 | 734 / 134 | 726 / 77.2 | 552 / 90.8 |
| 100,000 | 5.00% | ball | 1,385 / 808 | 573 / 158 | 567 / 104 | 440 / 113 |
| 100,000 | 5.00% | critical squares | 1,886 / 1,259 | 917 / 353 | 808 / 126 | 572 / 138 |
| 1,000,000 | 0.05% | box | 32.7 / 17.1 | 26.1 / 14.3 | 22.5 / 11.9 | 17.5 / 9.3 |
| 1,000,000 | 0.05% | ball | 32.3 / 16.7 | 25.8 / 14.1 | 22.2 / 11.7 | 17.3 / 9.2 |
| 1,000,000 | 0.05% | critical squares | 48.5 / 30.5 | 35.5 / 21.5 | 29.2 / 16.5 | 21.7 / 12.0 |
| 1,000,000 | 0.50% | box | 237 / 211 | 119 / 95.9 | 116 / 89.2 | 92.7 / 72.9 |
| 1,000,000 | 0.50% | ball | 194 / 170 | 120 / 97.8 | 116 / 91.8 | 89.8 / 71.6 |
| 1,000,000 | 0.50% | critical squares | 372 / 336 | 232 / 196 | 194 / 155 | 134 / 106 |
| 1,000,000 | 5.00% | box | 18,509 / 17,772 | 7,129 / 6,261 | 7,120 / 5,897 | 5,347 / 4,470 |
| 1,000,000 | 5.00% | ball | 13,408 / 12,845 | 5,185 / 4,553 | 5,178 / 4,288 | 3,901 / 3,284 |
| 1,000,000 | 5.00% | critical squares | 14,419 / 13,793 | 6,023 / 5,328 | 5,845 / 4,827 | 4,375 / 3,599 |

- The layout gains carry over to the paper's search. For the critical-square search, `tower32` has 55% to 70% fewer
  L1 misses than the baseline (for example 134 against 372 at n = 1,000,000 and radius 0.5%, and 4,375 against
  14,419 at radius 5%) and 61% to 74% fewer last-level misses at n = 1,000,000 (106 against 336, and 3,599 against
  13,793).
- The paper's search costs more than the simple ball search on every tree, but less so on the compact layouts: on the
  baseline it has up to 2.2 times the L1 misses of the ball query (93.7 against 43.0 at n = 100,000, radius 0.5%); on
  `tower32` 12% to 49% more (for example 134 against 90 at n = 1,000,000, radius 0.5%).
- Exception: for large queries at n = 100,000 `tower32` has more last-level misses than `compact32` (box 91 against
  77, critical squares 138 against 126), although fewer L1 misses. A large query walks whole subtrees of level 0, and
  the tower order spreads those over the copies of other levels. At n = 1,000,000 `tower32` is better at both
  levels. Not investigated further.
- In `compact`, `compact32` and `tower32` a leaf is read only where it can be reported (on level 0, under a critical
  square), because its tag says what it is; in the baseline the head of every child is read.
- Limits: as above (uniform 2D points, one machine, a few seeds, simulated misses, the marks of the search are not
  traced); only `locate`-style trees with `arena` placement; no updates between the queries.

## Five more point distributions against the kd-tree

At the supervisor's suggestion the comparison was repeated on five more distributions (`workload.hpp`; all generic in
the dimension, and the tests run them in 2D and 3D):

- `gaussian`: every coordinate independent and normal, mean 0.5 and standard deviation 0.1 of the width (one dense
  middle).
- `exponential`: every coordinate exponential with mean 0.1 (density falls smoothly from one corner).
- `grid`: a regular lattice, in random order. No two points coincide.
- `ring`: points within 0.2% of a circle of radius 0.4 around the centre.
- `zipf`: 32 Gaussian clusters, each with a standard deviation of 1% of the width, chosen with probability
  proportional to 1/rank, so a few clusters hold most of the points.

Setup: `--mode kd --variant tower32 --alloc arena --kd-leaf 20`, 2 seeds, both query modes, at 100,000 and 1,000,000
points. Result files labelled "kddist N 20 Q seed S" (N points, Q = `data` or `uniform`, S = 1 or 2); the 8 files
hold all five distributions. 0 mismatches in the sampled answers. Each cell is our time divided by the kd-tree's, a
mean over the seeds and (for boxes, balls) over the sizes of query; below 1 the quadtree is faster. "Largest box" is
side 0.1, aspect 1 (1% of the area).


100,000 points, queries at stored points

| Distribution | locate | nearest neighbour | boxes | balls | largest box | update | nn after updates | build |
|---|---|---|---|---|---|---|---|---|
| gaussian | 1.11 | 2.50 | 1.49 | 2.13 | 0.97 | 1.69 | 0.64 | 2.39 |
| exponential | 1.07 | 2.45 | 1.42 | 1.89 | 0.70 | 1.71 | 0.66 | 1.97 |
| grid | 1.16 | 2.87 | 1.47 | 2.22 | 1.49 | 1.79 | 0.66 | 1.90 |
| ring | 1.29 | 3.10 | 1.58 | 1.96 | 0.53 | 1.94 | 0.73 | 2.01 |
| zipf | 1.10 | 2.43 | 1.44 | 1.80 | 0.24 | 1.62 | 0.68 | 2.13 |

100,000 points, queries at random points

| Distribution | locate | nearest neighbour | boxes | balls | largest box | update | nn after updates | build |
|---|---|---|---|---|---|---|---|---|
| gaussian | 1.07 | 3.69 | 1.45 | 2.26 | 1.15 | 2.05 | 0.91 | 2.38 |
| exponential | 1.10 | 3.79 | 1.52 | 2.46 | 1.03 | 1.93 | 1.19 | 1.98 |
| grid | 1.16 | 3.34 | 1.40 | 2.60 | 1.28 | 1.86 | 0.97 | 1.95 |
| ring | 0.88 | 4.59 | 1.59 | 2.28 | 0.88 | 1.91 | 1.40 | 2.09 |
| zipf | 1.08 | 5.03 | 1.75 | 2.07 | 1.06 | 1.54 | 1.16 | 2.16 |

1,000,000 points, queries at stored points

| Distribution | locate | nearest neighbour | boxes | balls | largest box | update | nn after updates | build |
|---|---|---|---|---|---|---|---|---|
| gaussian | 0.81 | 1.54 | 0.64 | 0.80 | 0.12 | 1.84 | 0.61 | 1.35 |
| exponential | 0.82 | 1.60 | 0.58 | 0.81 | 0.09 | 2.03 | 0.44 | 1.19 |
| grid | 0.89 | 1.66 | 0.82 | 1.08 | 0.27 | 2.50 | 0.47 | 1.15 |
| ring | 0.88 | 1.73 | 0.53 | 0.62 | 0.05 | 2.10 | 0.55 | 1.12 |
| zipf | 0.91 | 1.67 | 0.53 | 0.69 | 0.04 | 2.34 | 0.39 | 1.03 |

1,000,000 points, queries at random points

| Distribution | locate | nearest neighbour | boxes | balls | largest box | update | nn after updates | build |
|---|---|---|---|---|---|---|---|---|
| gaussian | 0.78 | 2.61 | 0.73 | 1.11 | 0.21 | 1.97 | 0.72 | 1.18 |
| exponential | 0.93 | 2.94 | 0.72 | 1.03 | 0.14 | 1.75 | 0.69 | 1.12 |
| grid | 0.81 | 2.15 | 0.85 | 1.07 | 0.25 | 2.21 | 0.65 | 1.15 |
| ring | 0.86 | 1.82 | 0.78 | 1.07 | 0.10 | 1.98 | 0.56 | 1.15 |
| zipf | 0.83 | 4.30 | 0.88 | 1.05 | 0.13 | 1.82 | 0.77 | 1.25 |

- The picture does not change with the distribution. The ranking found on the first four distributions holds on all
  five new ones, at both sizes: nothing reverses and no new distribution is a special case.
- At 100,000 points the kd-tree is faster at nearest neighbour (2.4 to 5.0 times), at balls (1.8 to 2.6) and, on
  average, at boxes (1.4 to 1.75); looking up a stored point is nearly a tie (0.88 to 1.29). The exceptions are the
  largest boxes on dense data: `zipf` 0.24, `ring` 0.53 and `exponential` 0.70 with queries at stored points.
- At 1,000,000 points the quadtree is faster at looking up a stored point (0.78 to 0.93), at boxes on every
  distribution (0.53 to 0.88) and mostly at balls (0.62 to 1.11), and 3.7 to 25 times faster at the largest boxes
  with queries at stored points (4 to 10 times with random queries). Only nearest neighbour is still slower (1.5 to
  4.3 times).
- Updates: the kd-tree is 1.5 to 2.5 times faster on every distribution, and the gap is larger at 1,000,000 points
  (1.75 to 2.5) than at 100,000 (1.5 to 2.05). The quadtree wins nearest neighbour after the updates at stored points
  at both sizes (0.39 to 0.73) and at 1,000,000 points also with random queries (0.56 to 0.77); at 100,000 points with
  random queries it is a tie or a loss (0.91 to 1.40).
- Build: ours takes 1.9 to 2.4 times the kd-tree's time at 100,000 points and 1.0 to 1.35 times at 1,000,000.
- The `grid` is the least favourable to the quadtree for range queries (largest box 0.27, boxes 0.82 at 1,000,000
  points) and `zipf` and `ring` the most (0.04 and 0.05 for the largest box). A possible reason is that the
  whole-cell shortcut covers more of a query when the data is clumped or lies along a curve; a lattice fills every
  cell evenly. I did not test this.
- Limits: one machine; 2 seeds; the kd-tree is nanoflann as shipped (see the
  scope above); the parameters of each distribution (sd 0.1, mean 0.1, 32 clusters, radius 0.4) were fixed once and
  not varied.

## Updates: which half is slow, and what a tombstone could save

Measured 2026-11-20 on the PC (i5-10500, L1d 32 KiB, L2 256 KiB, L3 12 MiB, governor `powersave`, hardware counters not
readable: `perf_event_paranoid` = 4), tower32 and nanoflann (leaf 20), uniform and clustered points at 100,000 and
1,000,000, `--query-mode data`, pinned to CPU 2, median of three seeds (two for one clustered 1,000,000 case).
Command: `scripts/run_step1.sh 2` (`--mode kd --overlay on|off`). Files: label `step1 overlay *` (24 files). This is
the PC, not the laptop of the older sections; the two are not mixed.

Nanoseconds per call, uniform / clustered:

| | n | sqt erase | kd erase | sqt insert | kd insert | sqt locate of the victims | kd nearest at distance 0 |
|---|---|---|---|---|---|---|---|
| 100,000 | uniform | 483 | 74 | 359 | 608 | 268 | 884 |
| | clustered | 519 | 74 | 387 | 723 | 285 | 956 |
| 1,000,000 | uniform | 944 | 192 | 683 | 915 | 467 | 2189 |
| | clustered | 982 | 193 | 710 | 1033 | 495 | 2447 |

- The slow half is the **erase**: ours costs 6.5 times the kd-tree's at 100,000 and 5 times at 1,000,000, because
  nanoflann only marks the point removed. Our insert is *faster* than the kd-tree's (0.6 to 0.8 times).
- The erase + insert pair is 1.15 to 1.5 times slower than the kd-tree's (1.15 clustered and 1.25 uniform at 100,000;
  1.4 to 1.5 at 1,000,000), less than the 1.5 to 2.5 recorded on the laptop. The old "update" row is the mean per call, not per pair.
- **The bound.** Locating a victim (a `contains` in a tree not yet updated) costs about 55 percent of our erase, so
  unlinking costs the other 45 percent (217 ns at 100,000 uniform). A tombstone still has to locate the point, so the
  best it can do is replace our erase by the locate. The pair would then take 268 + 359 = 627 ns against the
  kd-tree's 682 ns (100,000 uniform), 1,150 against 1,107 (1,000,000 uniform) and 1,200 against 1,226 (1,000,000
  clustered): **level with the kd-tree at best, not clearly faster**, and before the tax on later queries (the kd-tree's
  lazy erase made its nearest neighbour 6.3 times slower after updates, ours 1.5 times).
- The sorted-points overlay does not matter here: on and off give the same update times within 1 percent. At n pairs
  of updates the arrays are dropped long before the end (the limit is n/64 updates).

**Does not show.** The tombstone was not built (a leaf has no spare bit, so it needs a side bitmap and a change in
every read path; see the step 1 branch report in `docs/decisions.md`), so the saving is a bound, not a measurement.
The locate pass runs in a clean tree, the erase pass in a tree that is changing, so their cache states differ. Each
call includes a measured clock read (about 20 ns) that is subtracted. Counters are not available, so we do not know
how many of the erase's nanoseconds are cache misses.

## Separating the whole-cell shortcut from the layout

Measured 2026-11-20 on the PC (as above), seeds 1 and 2, `--mode kd --shortcut on|off`, leaf 20, uniform and clustered
points at 100,000 and 1,000,000, query points taken from the data. Command: `scripts/run_step2.sh` (with
`PIN=2`). Files: `step2 kd *`, `step2 walk *`, `step2 sim *`. The simulated misses always count the walk (a traced tree
has no shortcut), so on versus off is a wall-time contrast here, not a miss contrast.

Median ns per exact box query (the quadtree's `eps 0.0` rows, the kd-tree's `exact` rows), square boxes of side 0.1
(large results) and 0.01, mean of seeds 1 and 2 (the kd-tree column: of the shortcut-off and shortcut-on runs):

| n | distribution | side | kd-tree | tower32 shortcut off | tower32 shortcut on |
|---|---|---|---|---|---|
| 100,000 | uniform | 0.1 | 7,910 | 12,553 | 9,572 |
| | clustered | 0.1 | 45,905 | 67,570 | 12,178 |
| 1,000,000 | uniform | 0.1 | 140,465 | 140,874 | 48,387 |
| | clustered | 0.1 | 1,230,960 | 1,149,265 | 67,323 |
| 100,000 | uniform | 0.01 | 649 | 890 | 911 |
| 1,000,000 | clustered | 0.01 | 73,682 | 72,775 | 52,475 |

- With the shortcut off, the quadtree is level with the kd-tree on large boxes at 1,000,000 points (0.93 to 1.00 times
  its time) and 1.5 to 1.6 times *slower* at 100,000. With it on, it is 2.9 to 18 times faster, except on uniform
  points at 100,000, where it is still 1.2 times slower (9,572 against 7,910 ns). **The large-range win
  is the shortcut, not the layout**: a kd-tree that answered a whole subtree from a sorted array could do the same.
- Small boxes: no effect (0.01 side, uniform: 890 against 911 ns), except clustered 1,000,000 where it helps (73 to 52
  microseconds).
- **Corrected 2026-12-14.** The first version of this table mixed seeds (shortcut off from seed 1, on from seed 2, the
  kd-tree the mean of the two) and averaged the quadtree's exact query with its eps 0.1 approximate one, which returns
  more points (1,141 against 951 per query at 100,000 uniform points) and is about twice as fast. The table and fig:shortcut
  now use exact queries only, both seeds; the claim "1.1 to 30 times faster" became "2.9 to 18 times, except uniform
  100,000".

**Does not show.** No hardware counters, so we cannot say how much of the remaining gap is cache and how much branches.
The shortcut is only built for D = 2 and untraced trees. Two seeds; the `uniform` query mode and the `walk` per-result
numbers are in the files but are not tabulated here. The simulated run at range-frac 0.1 failed at 1,000,000 points
(`std::bad_alloc`, the trace of 10 percent boxes is too large); only the 100,000-point run exists (`step2 sim
range-frac 0.1 n=100000 only`).

## A real point set: GeoNames

Measured 2026-11-22 on the PC (as above), 100,000 and 1,000,000 points from `allCountries` (GeoNames, CC BY 4.0, Web
Mercator on the 2^32 grid; `docs/datasets.md`), seeds 1 and 2, tower32 against nanoflann (leaf 20), pinned to CPU 2.
Command: `scripts/run_step3.sh` (`PIN=2`; `--mode app`). Files: `geoapp *` (4 files). Every row says its query count in
the file; the answers of the two trees agree on every query (`mismatch` 0).

Median ns per query (1,000,000 points; 100,000 in brackets):

| Application | kd-tree | tower32 | Ratio sqt / kd |
|---|---|---|---|
| nearest stored point | 582 (291) | 1,517 (1,094) | 2.6 (3.8) |
| eps-neighbourhood, about 100 points | 3,812 (1,706) | 5,400 (4,096) | 1.4 (2.4) |
| map window, about 100 points | 3,962 (1,972) | 4,046 (3,082) | 1.0 (1.6) |
| map window, about 1,000 points | 21,759 (8,818) | 18,926 (12,122) | 0.87 (1.4) |
| map window, about 10,000 points | 166,694 (54,211) | 55,082 (28,380) | 0.33 (0.52) |
| same, with a 10 percent approximation | | 11,899 (5,998) | 0.07 (0.11) |
| heat map 32 x 32, 30,000 points | 947,432 (621,116) | 1,221,008 (729,512) | 1.3 (1.2) |
| moving a point (erase + insert) | 870 (284) | 658 (422) | 0.76 (1.5) |
| rebuild from the live points (ms) | 216 (13) | 225 (20) | |

- The split the plan expected holds: **the kd-tree wins nearest neighbour and small neighbourhoods** (2.6 to 3.8 times
  at nearest neighbour); **the quadtree wins large map windows** (3 times at 10,000 results, 14 times with 10 percent
  approximation, at 1,000,000 points) and moves points faster at 1,000,000 (but not at 100,000).
- Break-even is around 1,000 results per window at 1,000,000 points.
- The heat map is not a win: the kd-tree lists every cell and still wins by 1.2 to 1.3 times, although ours only
  counts (the comparison is lopsided in the kd-tree's disfavour and it still wins).
- After the moves, the quadtree's windows are 1.1 to 1.6 times slower than a freshly rebuilt kd-tree, but its nearest
  neighbour is 1.3 times *faster* than the kd-tree's logarithmic forest (1,626 against 2,152 ns at 1,000,000).

**Does not show.** One data set, one hash-sampled subset of 2,000,000 distinct cells; no taxi data. The kd-tree for the
window after the moves is rebuilt from the live points, which is a generous baseline for it. The heat-map comparison is
asymmetric (counts against lists). The nearest-neighbour join and DBSCAN are single-query measures, not a full join or
a full clustering run. No hardware counters. The uniform and zipf controls follow below.

### Controls: the same workloads on generated points

Measured 2026-11-22 as above (`geoapp control n=... seed ...`, 4 files; the `--mode app` commands of `scripts/run_step3.sh`
with `--dist uniform,zipf` in place of `--csv`, run by hand because `CONTROLS=1` also repeats the GeoNames runs). Ratio
of tower32's time to the kd-tree's at 1,000,000 points, median of two seeds (GeoNames in brackets):

| Application | uniform | zipf | (GeoNames) |
|---|---|---|---|
| nearest stored point | 2.5 | 2.4 | (2.6) |
| eps-neighbourhood, about 100 points | 1.6 | 1.4 | (1.4) |
| map window, about 1,000 points | 0.79 | 0.96 | (0.87) |
| map window, about 10,000 points | 0.35 | 0.45 | (0.33) |
| heat map 32 x 32, 30,000 points | 1.3 | 1.2 | (1.3) |
| moving a point | 0.77 | 0.80 | (0.76) |

The real set behaves like the generated ones: the split in the section above (kd-tree wins nearest neighbour and small
neighbourhoods, quadtree wins windows of about 1,000 results and more and moves points faster at 1,000,000) is not
a property of GeoNames' clustering. At 100,000 points the quadtree is further behind on most rows; the 10,000-result window is the exception (0.55 on
uniform, 0.52 on GeoNames, 0.24 on zipf). Answers agree on every query
(`mismatch` 0). **Does not show:** anything about other real sets, or counters.

## The tombstone variant: erase cost, query tax and the rebuild threshold

Measured 2026-11-22 on the PC (i5-10500, L1d 32 KiB, L2 256 KiB, L3 12 MiB, governor `powersave`, no hardware counters),
`tombstone32` (an erase marks the leaf dead with one bit in the parent's child slot; `docs/decisions.md`) against
`tower32` and nanoflann (leaf 20), 100,000 and 1,000,000 points, uniform and clustered, seeds 1 and 2, pinned to CPU 2,
median of two seeds. Command: `scripts/run_tombstone.sh` (`PIN=2`; parts `kd`, `mixed` at 100,000 points only, `misses`).
Files: `tombstone kd` (8), `tombstone mixed` (4), `tombstone misses` (8), `tombstone churn *` (16). The tables give
uniform points; clustered is in the files and moves the same way. "Threshold f" rebuilds the tree with `bulk_build` inside
the erase that makes the dead leaves exceed the fraction f of all leaves; "never" does not rebuild.

Nanoseconds per call, mean over n erase + insert pairs (the rebuild time is inside the erase):

| n | | kd | tower32 | tombstone never | f = 0.5 | f = 0.25 | f = 0.1 |
|---|---|---|---|---|---|---|---|
| 100,000 | erase | 76 | 488 | 319 | 526 | 647 | 1,614 |
| | insert | 600 | 343 | 360 | 375 | 348 | 366 |
| | pair, mean per call | 337 | 419 | 337 | 462 | 495 | 990 |
| 1,000,000 | erase | 194 | 940 | 660 | 903 | 994 | 2,054 |
| | insert | 917 | 660 | 639 | 644 | 580 | 588 |
| | pair, mean per call | 558 | 797 | 647 | 767 | 781 | 1,301 |

- **The tombstone makes the erase 30 to 35 percent cheaper (never rebuilding), which is as far as the bound allowed.**
  It lands 72 ns (100,000) and 203 ns (1,000,000) above a plain locate (247 and 457 ns). The simulated misses agree: an
  erase touches the same lines as a locate (10.7 L1 misses at 100,000, 14.7 at 1,000,000) against 15.2 and 20.9 for
  tower32's erase.
- **Without rebuilding it reaches the kd-tree on the pair at 100,000 points (337 against 337) and comes within 16 percent
  at 1,000,000 (647 against 558).** With any rebuild policy it does not: threshold 0.5 costs about what tower32 costs
  (462 against 419; 767 against 797) and thresholds 0.25 and 0.1 cost more, because a rebuild costs about 220 ns per live
  point, paid inside the erase that triggers it. No threshold tried is both cheaper than tower32 and bounded in memory.
- **Never rebuilding is not free in space**: after n pairs the tree holds 650,000 nodes against 325,000 (100,000 points,
  uniform), because dead leaves and their copies stay.
- **Mixed updates and queries** (100,000 points, one listing box query of side 0.01 per round of u erase + insert pairs,
  ns per round, tower32 without rebuild / tombstone never / f = 0.5): u = 1: 2,384 / 1,934 / 2,120; u = 10: 9,060 /
  8,217 / 10,011; u = 100: 81,662 / 70,124 / 89,167; u = 1000: 797,239 / 691,211 / 880,506. Never rebuilding is 9 to 19
  percent faster than tower32; threshold 0.5 is 11 percent faster at u = 1 and 9 to 10 percent slower from u = 10 up.
  Rebuilding tower32 on a fixed schedule every 100 or 1000 updates is 7 to 190 times slower than either; every 10,000
  updates it is 0.9 to 3 times tower32 without rebuilds.
- **Query tax.** *Nearest neighbour*: none; after n pairs it takes 567 to 590 ns (100,000) and 843 to 1,093 ns
  (1,000,000) for every threshold, against 719 and 1,206 for tower32 and 979 and 2,554 for the kd-tree's forest.
  *Locate misses* after churn grow from 14.7 to 16.7 per query after n updates (1,000,000 points, never) and return to 14.7
  once a rebuild has happened. *Large boxes* (side 0.1, listing) after n pairs: 28,001 ns (never) against 17,071
  (tower32) at 100,000 points and 625,217 against 403,903 at 1,000,000, 1.5 to 1.6 times slower; the other thresholds
  give 10,783 to 17,843 and 48,947 to 294,990 depending on where in the rebuild cycle the measurement falls. For
  reference, the same box on a fresh tree is 9,572 and 48,387 ns (section on the shortcut): updates cost tower32 its
  shortcut too, and dead leaves add to that.

**What it means.** The tombstone buys a cheaper erase and costs a bigger tree and slower large boxes; it does not make
the quadtree faster than the kd-tree at updates, except at 100,000 points when it never rebuilds. The kd-tree's
advantage on erases stays (76 and 194 ns against 319 and 660). Our insert stays faster than the kd-tree's.

**Does not show.** Threshold 0.5 is the default only because it was provisional; the curve above shows no value that
dominates. "After n pairs" large-box numbers depend on where in the rebuild cycle the measurement falls, so they are not
monotonic in the threshold. The hardware erase time at 100,000 points (439 ns tombstone against 409 ns tower32, `misses`
files) points the other way from the 30 percent fewer misses and is not explained (the 200,000 timed erases on a
100,000-point tree include rebuilds, which we did not separate). Mixed runs at 1,000,000 points were not made. Two seeds,
no counters.

## A second real point set: NYC taxi pickups

Measured 2026-11-22 as above, 100,000 and 1,000,000 points from the 2014 NYC yellow-taxi pickup positions (NYC Open Data
`gkne-dk5s`; 2,000,000 distinct cells after cleaning; `docs/datasets.md`), seeds 1 and 2, `--mode app`, tower32 against
nanoflann (leaf 20). Command: `scripts/run_step3b.sh` (`PIN=2`). Files: `geoapp nyctaxi n=...` (4, in the `geoapp *`
family). Answers agree on every query. Ratio of tower32's time to the kd-tree's at 1,000,000 points (GeoNames in
brackets; 100,000 points in the second line):

| Application | 1,000,000 points | 100,000 points |
|---|---|---|
| nearest stored point | 2.61 (2.61) | 3.67 (3.76) |
| eps-neighbourhood, about 100 points | 1.37 (1.42) | 2.31 (2.40) |
| map window, about 100 points | 1.00 (1.02) | 1.54 (1.56) |
| map window, about 1,000 points | 0.97 (0.87) | 1.54 (1.37) |
| **map window, about 10,000 points** | **0.96 (0.33)** | **1.46 (0.52)** |
| heat map 32 x 32, 30,000 points | 1.24 (1.29) | 1.58 (1.55) |
| moving a point | 0.89 (0.76) | 1.68 (1.49) |

- Every row repeats the GeoNames result **except the large window**: on GeoNames the quadtree wins windows of about
  10,000 results by 3 times (14 times with a 10 percent approximation); on the taxi pickups it only ties the kd-tree
  (139,000 to 150,000 ns against 144,000 to 155,000 at 1,000,000 points) and the 10 percent approximation does not help
  (162,000 to 172,000 ns, against 10,000 to 14,000 on GeoNames).
- So **the large-window win is not a property of real data in general**: it holds for GeoNames and the generated sets
  (uniform 0.35, zipf 0.45) and not for one dense city.
- The nearest-neighbour, small-window and heat-map conclusions hold on both sets.

**Does not show: why.** *(Answered the same day: the shortcut never fired on this set because of how its rule counted
points. See "Why the taxi windows did not win", next; the paragraph below is what we knew before.)* We did not investigate. The set spans 0.18 percent of the domain per axis (the windows' side is
under 0.05 percent of the domain, so the file records 0.0), and its points are street-aligned; both are candidate
explanations for the whole-cell shortcut not firing, and neither is tested (a run with `--shortcut off` on this set would
show whether the shortcut is involved at all). The move radius is a fixed fraction of the domain, about 6 km here, coarse
for one city; the moving-points row is therefore not comparable with GeoNames. Two seeds, no counters, one city, one year.

## Why the taxi windows did not win

Measured and fixed 2026-11-22 on the PC (`khang-tran-pc`, i5-10500, governor `powersave`, no counters), `--mode app`,
tower32 against nanoflann (leaf 20), pinned to CPU 0, 1,000,000 points unless stated. Command: `scripts/run_occ_rule.sh`
(`RULE=old BENCH=<binary built before the change>` for the six old-rule controls, then `RULE=new`); the replay below is
`scripts/window_decomposition.py`; the altered copies are `scripts/taxi_controls.py`. Files: `occ-rule old ...` (6) and
`occ-rule new ...` (17), the `occ-rule *` family. Every answer agrees with the kd-tree's (0 mismatches in all 23 files).

**Question.** On the NYC taxi pickups the quadtree's win on large windows disappeared (ratio 0.96, GeoNames 0.33),
and the 10 percent approximation, 14 times faster than exact on GeoNames, was 10 percent slower. Was the data wrong, or
the tree?

**The data is valid.** 2,000,000 distinct cells, all inside the New York area once converted back to longitude and
latitude (the file's y grows northward, so latitude comes out mirrored; the shape is the same and a quadtree does not
care). It is unusual in two ways. It lies in a patch 0.18 percent of the domain wide (a box of 7.7 million cells on the
4.3 billion grid, 2^22.9), and 90 percent of it falls in about 1 percent of that box (Manhattan). And it sits on a
lattice: only 115,904 distinct x values and 138,397 distinct y values among the 2,000,000 points, 12 cells apart in x and
16 in y (taxi GPS is rounded to 1e-6 degree).

**Three copies pull the explanations apart.** Ratio of tower32's time to the kd-tree's, window of about 10,000 points
(side 2.3e-5 of the domain on the taxi set, 1.3e-2 on the stretched copies):

| point set | shortcut on, old rule | shortcut off | shortcut on, new rule |
|---|---|---|---|
| taxi | 0.97 | 0.97 | **0.28** |
| taxi stretched to fill the grid (x557) | 0.71 | 0.98 | **0.28** |
| taxi moved off the lattice | 0.97 | not run | **0.27** |
| stretched and off the lattice | 0.70 | not run | **0.29** |

- **The lattice is not the cause** (off the lattice the ratio is the same, 0.97 old rule, 0.27 new).
- **The shortcut is the cause.** With it off, every copy is 0.97 to 0.98, the same as the original: the original taxi
  set was not using it at all. With it on, the stretched copy was already faster (0.71) under the old rule, without any
  change to the set's shape, only its size.
- **Why size mattered: the rule that decides when the shortcut applies.** `report_all` answers a cell from the sorted
  arrays only if the cell "would hold at least 8 points if the points were spread evenly over the domain"
  (`kScanMin`, "Reporting a whole cell as one run of the Morton order"). That counts the *domain*, not the data. A city
  occupies a millionth of it, so a cell of the size a window needs expects almost no points and never qualifies, though
  the cell may hold hundreds of thousands. A first fix measured against the smallest cell containing all the points
  (level 24 here) changed nothing (139,844 ns against 140,470), because the points are not even spread inside it either.
- **Replaying the window outside the tree** (`scripts/window_decomposition.py`, 60 windows per file): on all three point
  sets the walk is the same, about 800 cells visited and 250 whole cells per window, and 92 to 94 percent of the reported
  points lie in whole cells holding at least 8 points (the most any rule could answer from the arrays). What differs is
  the share the old rule answered from them: **GeoNames 75 percent, stretched taxi 35, taxi 0.**

**The change.** `bulk_build` now counts, for each level, the cells that hold a point (one pass over the sorted keys:
two neighbours are in different cells of level k exactly when their xor has more than 2k bits), and a cell is answered
from the arrays if the occupied cells of its level average at least 8 points. For uniform points this is the old rule;
for clustered ones it follows the clusters; it needs no scale and no position. Replayed share of the points answered
from the arrays: taxi 94 percent, stretched taxi 90, GeoNames 92. Decision 2026-11-22.

**Effect** (ratio to the kd-tree; old rule from the `geoapp *` files, new rule from `occ-rule new` ones, two seeds):

| window of about 10,000 points | 1,000,000 old | 1,000,000 new | 100,000 old | 100,000 new |
|---|---|---|---|---|
| NYC taxi | 0.96 | **0.28, 0.27** | 1.46 | **0.45, 0.44** |
| GeoNames | 0.35, 0.32 | **0.25, 0.23** | 0.52 | **0.41, 0.41** |
| zipf (generated) | 0.48, 0.43 | **0.25, 0.23** | 0.17, 0.32 | **0.15, 0.22** |
| uniform (generated) | 0.35, 0.35 | 0.35, 0.36 | 0.56, 0.54 | 0.56, 0.54 |

The 10 percent approximation now also works on the taxi set (11,075 and 11,171 ns, 13 times faster than the kd-tree's
145,000 to 158,000, against 162,000 before). Windows of about 1,000 points: taxi 0.97 to 0.58, GeoNames 0.87 to 0.63 at
1,000,000 points. Uniform points are unchanged (as they should be), and the other rows of the application comparison
(nearest neighbour, eps-neighbourhood, heat map, moving points) are within noise of the earlier runs.

**What this changes for earlier results.**
- Every **timing** of tower32 on a **non-uniform** point set made before this change used the old rule: the five-new
  -distributions comparison (large boxes), the `geoapp` runs, and the update and overlay runs on clustered sets. Their
  large-window and large-box numbers are conservative; they are not wrong, and the files are unchanged. Uniform runs
  (including the tombstone and churn runs) are unaffected. Re-run before quoting a clustered-set figure.
- **Simulated miss counts are unaffected** (the traced tree has no sorted arrays), so the layout findings stand. Hardware
  counters of range queries on clustered sets would be affected; none exist.
- The report's claim "the quadtree wins large windows" now holds on all four sets tried (GeoNames, taxi, zipf, uniform),
  **by a margin that depends on one rule that we had set to a guess** (threshold 8, unchanged, never tuned).

**Does not show.** Why the heat map (counting 32 x 32 cells, ratio 1.2 to 1.3) did not move; we did not look. That the threshold 8 is right for the new rule: only one value was run. That a
kd-tree could not use the same trick (it could keep counts per node, which nanoflann as shipped does not). Two seeds, one
machine, one city, no counters, a governor on `powersave`. The occupied-cell counts are made at the build and not updated
by inserts and erases; the arrays are dropped after n/64 updates, so they are stale only until then.

## Timings re-run under the occupied-cell rule

Run 2026-11-22 on the PC after the change in "Why the taxi windows did not win", with `scripts/run_rerun_clustered.sh`
(`step1`, `step2 kd` and `step2 walk` as `scripts/run_step1.sh` and `run_step2.sh`, then the five distributions of
"Five more point distributions against the kd-tree" on the PC). Files: `rerun step1 overlay *` (24), `rerun step2 kd *`
(8), `rerun step2 walk *` (8), `rerun kddist *` (4). The old files are untouched; the `geoapp` runs were redone as
`occ-rule new` (above). Not redone: the laptop runs (`kd3` to `kd1m`, `kddist`), which stay as the old-rule record, and
the simulated runs (`step2 sim`), which the rule does not touch.

**Large boxes on clustered points.** Ratio of tower32's time to the kd-tree's, 1,000,000 points, queries at stored
points, shortcut on, mean of 2 seeds (PC, old rule to new rule):

| box | clustered | uniform |
|---|---|---|
| side 0.01, aspect 1 | 0.71 to **0.43** | 1.19 to 1.19 |
| side 0.1, aspect 1 | 0.055 to 0.045 | 0.34 to 0.35 |
| side 0.1, aspect 100 | 0.48 to **0.31** | 0.92 to 0.92 |

**The five distributions on the PC, new rule** (same ratio, 1,000,000 points, 2 seeds): side 0.01 aspect 1 / side 0.1
aspect 1 / side 0.1 aspect 100. exponential 0.59 / 0.09 / 0.40; gaussian 0.80 / 0.15 / 0.55; grid 1.27 / 0.34 / 0.89;
ring 0.24 / 0.05 / 0.20; zipf 0.38 / 0.04 / 0.28. The grid, which has no clusters, behaves like uniform (the quadtree
still loses the thin and the medium boxes); the others win everywhere except the gaussian's medium box, and the win
grows with how clustered the set is.

**Updates are unchanged** (as they should be: the rule only picks how a whole cell is answered). Erase and insert of
tower32 with the overlay on, mean of 3 seeds, old to new: clustered 100,000 points 518 to 515 and 388 to 363 ns,
1,000,000 points 980 to 973 and 710 to 682; uniform 488 to 490 and 361 to 343, 943 to 941 and 686 to 656. So the
"Updates: which half is slow" numbers stand.

**Does not show.** The table compares the PC with itself (old and new rule on one machine); the five-distribution
numbers have no old-rule PC counterpart, only the laptop's, and are not subtracted from them. Two seeds, no counters,
`powersave`. The `step2` shortcut-off and walk-profile files were re-run but not tabulated here; the walk profile's
per-result cost on clustered sets is where a further effect would show.

## Step 5: miss sweeps on five distributions, and 3D

Run 2026-11-22 on the PC with `scripts/run_step5_sweeps.sh` (simulated, machine cache model, `--query-mode data`, arena
pools, 20,000 operations of which the first fifth warm up, seeds 1 and 2); tables made by
`scripts/sweep5_table.py --dim 2` and `--dim 3`. Files: `sweep5 <dist> ...` (2D) and `sweep5 3d <dist> ...` (3D), the
`sweep5 *` family. 3D is new: `sqt_bench --dim 3` in the `sim` and `breakdown` modes, sweeps in the server, and the
3D tree view (`POST /api/tree3`); the hardware, kd and application modes stay 2D (decision 2026-11-22). Results are
simulated misses per operation, "L1 / last level", mean of 2 seeds. Run-to-run noise of the simulator is up to 4 percent
on single entries (the arena's base address moves the cache-set mapping; two runs of one binary differ by that much),
so read differences below about 5 percent as nothing.

**2D: the layout gain holds on five more distributions.** Against the baseline, tower32 saves, in L1 and last-level
misses at 1,000,000 points (at 100,000 the L1 savings are the same within 3 points and the last-level ones larger, 55 to 67 percent; not investigated why): locate 53 to 54 percent and 52 percent, nn 42 to 44
and 52 to 56, erase 35 to 40 and 44 to 46, insert 54 to 56 and 55 to 57, range 46 to 61 and 43 to 77. This is the
uniform result of "Compact32 and tower32" (locate 55 and 59 percent at 1,000,000 points with uniform queries) reproduced
with queries at stored points, with a slightly smaller last-level saving. The steps repeat too (gaussian, locate,
1,000,000 points, L1: 32.2 baseline, 22.6 compact, 18.3 compact32, 14.8 tower32). No distribution reverses anything. The
largest range gains are on the clustered sets (ring 61 and 74 percent, zipf 61 and 77) where a box returns the most
points; the grid, with no clusters, is the least (47 and 43).

**3D: almost all of the gain is the compaction; the tower order adds almost nothing.** Uniform, 1,000,000 points,
locate, L1 / last level: baseline 40.0 / 14.8, compact 18.7 / 6.8, compact32 18.8 / 6.8, tower32 18.8 / 6.8. At 100,000
points: 30.2 / 5.95, 13.7 / 2.79, 13.7 / 2.68, 13.6 / 2.68. The compact trees save 53 to 55 percent of the baseline's
L1 misses (a baseline node is 104 bytes in 3D, a compact32 internal node 64 and a leaf 12), but compact32 and tower32
are within noise of `compact` on L1 for locate, insert and erase and gain 3 to 4 percent on nn and, on range, 1 to 2 percent on uniform and gaussian points but 10 to 13 percent on the
clustered and zipf ones; in 2D the three steps remove 30, 19 and 19 percent (22.6, 18.3, 14.8 from 32.2). A plausible reason,
not tested: a 3D internal node is a whole 64-byte line, so a tower has no half-line neighbour to share with. It would
need a variant with a smaller 3D node (fewer bits per reference) to test.

**What it does not show.** Two seeds; simulated misses only (no 3D timings or counters; the hardware modes are 2D);
one cache model; 3D range boxes of 0.3 percent and 2D boxes of 0.1 percent, chosen small so that the trace fits in
memory (a 1 percent box on 1,000,000 zipf points died of `bad_alloc`), so the range rows are not the same query as in
"Compact32 and tower32" (1 percent). **The insert rows of the distributions whose structure depends on the seed
(2D zipf, 3D clustered and zipf) are artifacts:** the points to insert are generated with another seed, so their cluster
centres lie elsewhere and the inserts fall in empty space (zipf insert at 1,000,000 points 23.4 / 4.1 against 34 / 14
for the other four). The earlier clustered insert rows have the same flaw. Not fixed; use the other rows. The L1 gap
between simulated and measured misses (about 40 against 21 at 100,000 points, `docs/measurement.md`) and real-hardware
counters for the real-data runs were **not** done: they need `kernel.perf_event_paranoid` at 2 or below, which is 4 on
this machine and needs your `sudo`.

### Tables, 2D (gaussian, exponential, grid, ring, zipf)

### n = 100,000

| distribution | operation | baseline | compact | compact32 | tower32 | tower32 saves (L1, last) |
|---|---|---|---|---|---|---|
| exponential | locate | 23.89 / 5.05 | 16.64 / 3.34 | 13.44 / 2.16 | 10.76 / 2.14 | 55%, 58% |
| exponential | insert | 26.56 / 7.23 | 18.40 / 4.66 | 14.16 / 2.82 | 11.63 / 2.74 | 56%, 62% |
| exponential | erase | 25.31 / 6.54 | 21.78 / 4.49 | 18.91 / 2.45 | 15.10 / 2.43 | 40%, 63% |
| exponential | nn | 38.07 / 6.28 | 30.45 / 4.19 | 26.18 / 2.28 | 20.69 / 2.27 | 46%, 64% |
| exponential | range | 31.53 / 5.52 | 25.55 / 3.81 | 22.62 / 2.10 | 17.33 / 2.23 | 45%, 60% |
| gaussian | locate | 23.88 / 5.05 | 16.61 / 3.34 | 13.45 / 2.17 | 10.84 / 2.14 | 55%, 58% |
| gaussian | insert | 26.52 / 7.27 | 18.36 / 4.69 | 14.20 / 2.83 | 11.72 / 2.75 | 56%, 62% |
| gaussian | erase | 25.28 / 6.58 | 21.66 / 4.51 | 18.96 / 2.47 | 15.24 / 2.45 | 40%, 63% |
| gaussian | nn | 38.82 / 6.27 | 30.90 / 4.18 | 26.60 / 2.27 | 21.04 / 2.27 | 46%, 64% |
| gaussian | range | 26.93 / 5.41 | 21.64 / 3.98 | 18.72 / 2.30 | 14.45 / 2.35 | 46%, 57% |
| grid | locate | 23.30 / 4.72 | 16.00 / 3.07 | 13.01 / 1.95 | 10.41 / 1.97 | 55%, 58% |
| grid | insert | 26.90 / 9.08 | 18.44 / 5.85 | 14.30 / 3.29 | 11.73 / 3.49 | 56%, 62% |
| grid | erase | 24.29 / 5.96 | 20.73 / 4.03 | 17.87 / 2.21 | 14.33 / 2.24 | 41%, 62% |
| grid | nn | 38.43 / 6.01 | 30.71 / 3.89 | 26.75 / 2.00 | 20.77 / 2.05 | 46%, 66% |
| grid | range | 23.38 / 4.54 | 17.33 / 3.31 | 14.46 / 2.03 | 11.50 / 2.06 | 51%, 55% |
| ring | locate | 26.55 / 5.15 | 18.81 / 3.44 | 15.02 / 2.23 | 12.58 / 2.20 | 53%, 57% |
| ring | insert | 29.37 / 7.39 | 20.61 / 4.83 | 15.79 / 2.92 | 13.53 / 2.83 | 54%, 62% |
| ring | erase | 27.92 / 6.70 | 24.27 / 4.64 | 21.74 / 2.52 | 18.06 / 2.52 | 35%, 62% |
| ring | nn | 43.01 / 6.42 | 34.76 / 4.32 | 30.07 / 2.33 | 24.17 / 2.33 | 44%, 64% |
| ring | range | 54.51 / 5.25 | 41.29 / 3.00 | 38.02 / 1.45 | 29.76 / 1.71 | 45%, 67% |
| zipf | locate | 24.31 / 5.04 | 17.27 / 3.35 | 13.85 / 2.17 | 11.24 / 2.15 | 54%, 57% |
| zipf | insert | 21.21 / 3.55 | 14.45 / 1.97 | 10.49 / 1.05 | 10.12 / 1.00 | 52%, 72% |
| zipf | erase | 25.67 / 6.60 | 22.24 / 4.54 | 19.65 / 2.48 | 15.98 / 2.46 | 38%, 63% |
| zipf | nn | 41.22 / 6.27 | 33.53 / 4.19 | 28.91 / 2.27 | 23.07 / 2.26 | 44%, 64% |
| zipf | range | 44.68 / 4.92 | 33.97 / 3.33 | 30.88 / 1.73 | 24.09 / 1.92 | 46%, 61% |

### n = 1,000,000

| distribution | operation | baseline | compact | compact32 | tower32 | tower32 saves (L1, last) |
|---|---|---|---|---|---|---|
| exponential | locate | 32.22 / 11.84 | 22.52 / 8.17 | 18.32 / 6.58 | 14.78 / 5.70 | 54%, 52% |
| exponential | insert | 34.46 / 13.97 | 23.95 / 9.42 | 18.83 / 7.00 | 15.25 / 6.07 | 56%, 57% |
| exponential | erase | 33.80 / 13.57 | 29.30 / 11.15 | 25.85 / 8.78 | 20.98 / 7.35 | 38%, 46% |
| exponential | nn | 50.62 / 18.18 | 40.55 / 13.77 | 35.24 / 10.78 | 28.40 / 8.63 | 44%, 53% |
| exponential | range | 89.33 / 57.30 | 58.40 / 31.02 | 54.68 / 25.51 | 43.03 / 20.39 | 52%, 64% |
| gaussian | locate | 32.20 / 11.83 | 22.59 / 8.17 | 18.31 / 6.58 | 14.81 / 5.70 | 54%, 52% |
| gaussian | insert | 34.43 / 13.96 | 24.00 / 9.42 | 18.78 / 6.99 | 15.26 / 6.08 | 56%, 56% |
| gaussian | erase | 33.77 / 13.59 | 29.26 / 11.16 | 25.79 / 8.78 | 21.20 / 7.38 | 37%, 46% |
| gaussian | nn | 51.93 / 18.23 | 41.48 / 13.84 | 35.85 / 10.79 | 28.86 / 8.67 | 44%, 52% |
| gaussian | range | 53.43 / 28.96 | 41.20 / 20.73 | 37.36 / 17.00 | 29.09 / 13.86 | 46%, 52% |
| grid | locate | 31.11 / 10.88 | 21.63 / 7.47 | 17.73 / 5.99 | 14.16 / 5.20 | 54%, 52% |
| grid | insert | 34.98 / 16.37 | 24.25 / 11.19 | 19.14 / 8.27 | 15.48 / 7.35 | 56%, 55% |
| grid | erase | 31.73 / 11.68 | 27.47 / 9.66 | 23.40 / 7.66 | 19.13 / 6.50 | 40%, 44% |
| grid | nn | 54.42 / 18.48 | 44.28 / 14.14 | 39.19 / 10.83 | 30.75 / 8.19 | 43%, 56% |
| grid | range | 34.20 / 13.72 | 27.28 / 11.81 | 23.61 / 9.49 | 18.02 / 7.80 | 47%, 43% |
| ring | locate | 35.04 / 11.94 | 25.00 / 8.29 | 19.97 / 6.66 | 16.61 / 5.77 | 53%, 52% |
| ring | insert | 37.26 / 14.15 | 26.44 / 9.58 | 20.46 / 7.09 | 17.07 / 6.16 | 54%, 56% |
| ring | erase | 36.62 / 13.74 | 32.09 / 11.32 | 28.62 / 8.93 | 23.94 / 7.50 | 35%, 45% |
| ring | nn | 56.09 / 18.49 | 45.55 / 14.08 | 39.64 / 10.95 | 32.35 / 8.78 | 42%, 53% |
| ring | range | 259.78 / 206.35 | 130.07 / 80.40 | 125.68 / 65.75 | 100.34 / 54.46 | 61%, 74% |
| zipf | locate | 32.83 / 11.84 | 23.18 / 8.19 | 18.75 / 6.58 | 15.24 / 5.71 | 54%, 52% |
| zipf | insert | 23.41 / 4.05 | 15.94 / 2.35 | 11.67 / 1.37 | 10.83 / 1.27 | 54%, 69% |
| zipf | erase | 34.41 / 13.61 | 29.93 / 11.20 | 26.74 / 8.80 | 22.01 / 7.39 | 36%, 46% |
| zipf | nn | 54.53 / 18.27 | 44.15 / 13.88 | 38.63 / 10.83 | 31.31 / 8.69 | 43%, 52% |
| zipf | range | 197.55 / 132.62 | 102.39 / 49.48 | 98.45 / 39.83 | 77.55 / 30.49 | 61%, 77% |


### Tables, 3D (uniform, clustered, gaussian, zipf)

### n = 100,000

| distribution | operation | baseline | compact | compact32 | tower32 | tower32 saves (L1, last) |
|---|---|---|---|---|---|---|
| clustered | locate | 33.00 / 6.10 | 15.09 / 2.86 | 15.09 / 2.76 | 15.13 / 2.76 | 54%, 55% |
| clustered | insert | 32.22 / 5.94 | 12.01 / 1.59 | 11.60 / 1.34 | 11.54 / 1.34 | 64%, 77% |
| clustered | erase | 34.35 / 7.77 | 19.84 / 3.96 | 20.28 / 3.33 | 19.99 / 3.27 | 42%, 58% |
| clustered | nn | 63.92 / 8.62 | 39.91 / 3.65 | 39.94 / 3.24 | 38.34 / 3.18 | 40%, 63% |
| clustered | range | 59.11 / 8.14 | 38.15 / 2.73 | 38.14 / 2.06 | 34.40 / 2.24 | 42%, 72% |
| gaussian | locate | 30.53 / 6.00 | 13.90 / 2.81 | 13.90 / 2.71 | 13.90 / 2.71 | 54%, 55% |
| gaussian | insert | 35.95 / 10.50 | 15.17 / 3.78 | 14.81 / 3.44 | 14.80 / 3.41 | 59%, 68% |
| gaussian | erase | 31.68 / 7.65 | 18.21 / 3.89 | 18.31 / 3.28 | 17.96 / 3.22 | 43%, 58% |
| gaussian | nn | 58.86 / 8.44 | 36.12 / 3.59 | 36.20 / 3.19 | 34.52 / 3.13 | 41%, 63% |
| gaussian | range | 30.77 / 5.67 | 16.89 / 3.20 | 16.89 / 2.94 | 16.49 / 2.88 | 46%, 49% |
| uniform | locate | 30.16 / 5.95 | 13.66 / 2.79 | 13.66 / 2.68 | 13.63 / 2.68 | 55%, 55% |
| uniform | insert | 35.30 / 10.40 | 14.87 / 3.74 | 14.51 / 3.40 | 14.46 / 3.37 | 59%, 68% |
| uniform | erase | 31.26 / 7.56 | 18.04 / 3.86 | 17.77 / 3.24 | 17.36 / 3.18 | 44%, 58% |
| uniform | nn | 53.48 / 8.39 | 32.67 / 3.60 | 32.67 / 3.22 | 31.30 / 3.12 | 41%, 63% |
| uniform | range | 29.53 / 5.74 | 14.66 / 2.97 | 14.65 / 2.83 | 14.51 / 2.80 | 51%, 51% |
| zipf | locate | 33.01 / 6.09 | 15.25 / 2.86 | 15.25 / 2.76 | 15.23 / 2.76 | 54%, 55% |
| zipf | insert | 32.14 / 5.95 | 12.41 / 1.59 | 12.01 / 1.34 | 12.04 / 1.34 | 63%, 77% |
| zipf | erase | 34.33 / 7.77 | 19.95 / 3.95 | 20.35 / 3.33 | 19.93 / 3.27 | 42%, 58% |
| zipf | nn | 63.72 / 8.61 | 39.36 / 3.63 | 39.34 / 3.22 | 37.71 / 3.16 | 41%, 63% |
| zipf | range | 66.76 / 7.57 | 42.34 / 2.62 | 42.33 / 1.99 | 37.70 / 2.18 | 44%, 71% |

### n = 1,000,000

| distribution | operation | baseline | compact | compact32 | tower32 | tower32 saves (L1, last) |
|---|---|---|---|---|---|---|
| clustered | locate | 43.60 / 15.01 | 20.51 / 6.85 | 20.50 / 6.84 | 20.51 / 6.83 | 53%, 54% |
| clustered | insert | 33.88 / 5.96 | 12.63 / 1.60 | 12.21 / 1.35 | 12.25 / 1.35 | 64%, 77% |
| clustered | erase | 44.83 / 16.75 | 26.54 / 9.40 | 27.30 / 8.88 | 26.84 / 8.59 | 40%, 49% |
| clustered | nn | 83.19 / 26.48 | 53.37 / 14.05 | 53.36 / 13.92 | 51.86 / 12.66 | 38%, 52% |
| clustered | range | 195.35 / 138.08 | 114.18 / 68.31 | 114.19 / 64.51 | 99.53 / 53.34 | 49%, 61% |
| gaussian | locate | 41.00 / 14.92 | 19.19 / 6.83 | 19.19 / 6.81 | 19.16 / 6.82 | 53%, 54% |
| gaussian | insert | 45.49 / 19.27 | 20.17 / 7.63 | 19.81 / 7.31 | 19.75 / 7.29 | 57%, 62% |
| gaussian | erase | 42.42 / 16.64 | 25.10 / 9.34 | 25.35 / 8.80 | 24.89 / 8.51 | 41%, 49% |
| gaussian | nn | 76.88 / 26.09 | 48.43 / 13.93 | 48.43 / 13.82 | 46.89 / 12.57 | 39%, 52% |
| gaussian | range | 46.44 / 19.15 | 27.88 / 11.46 | 27.88 / 11.25 | 26.62 / 10.34 | 43%, 46% |
| uniform | locate | 40.01 / 14.82 | 18.74 / 6.78 | 18.75 / 6.77 | 18.79 / 6.77 | 53%, 54% |
| uniform | insert | 44.46 / 19.19 | 19.69 / 7.60 | 19.35 / 7.28 | 19.36 / 7.25 | 56%, 62% |
| uniform | erase | 41.48 / 16.53 | 24.51 / 9.27 | 24.54 / 8.74 | 24.20 / 8.45 | 42%, 49% |
| uniform | nn | 70.45 / 26.07 | 44.25 / 13.89 | 44.26 / 13.79 | 42.94 / 12.54 | 39%, 52% |
| uniform | range | 39.29 / 14.76 | 21.10 / 8.11 | 21.10 / 8.06 | 20.85 / 7.84 | 47%, 47% |
| zipf | locate | 43.73 / 15.02 | 20.54 / 6.90 | 20.54 / 6.88 | 20.50 / 6.89 | 53%, 54% |
| zipf | insert | 34.79 / 5.96 | 13.68 / 1.60 | 13.28 / 1.35 | 13.20 / 1.35 | 62%, 77% |
| zipf | erase | 45.18 / 16.81 | 26.75 / 9.41 | 27.33 / 8.91 | 26.98 / 8.63 | 40%, 49% |
| zipf | nn | 84.38 / 26.52 | 53.00 / 14.12 | 52.97 / 13.99 | 51.37 / 12.73 | 39%, 52% |
| zipf | range | 257.33 / 174.41 | 133.86 / 72.32 | 133.84 / 68.40 | 118.34 / 54.89 | 54%, 69% |



## What went wrong in the first hardware run (2026-11-23)

Written down so the same mistakes are not made again (the rules are in `AGENTS.md`, "Running long benchmarks";
the decision is in `docs/decisions.md`, 2026-11-23).

- **Out of memory.** `scripts/run_step5_hw.sh` (`--mode both`, 4 layouts, locate/nn/erase/range) was killed by the
  kernel while it ran the taxi set at 100,000 points; the Claude Code session died with it and the file of the command
  in progress was lost (a result file is written when a command ends). Eight commands had finished (uniform and
  GeoNames). **Cause:** the simulator keeps the whole trace in memory, and the range box was a fraction of the
  *domain*: the city fills 0.2 percent of it, so a box of side 0.001 returns almost every point. One query of that box
  costs 932,915 simulated misses (173 for a box of side 1e-6), and 20,000 queries need tens of GB (a test with 200
  queries already used 3.7 GB). **Fix:** a taxi box of side 1e-6, and a `ulimit -v` cap on every command so a
  runaway trace stops with `std::bad_alloc` instead of taking the machine down. **Rule:** size a box to the data, test
  one command with a few queries and `/usr/bin/time -v` before looping, and do not restart a command killed for
  memory without finding out why.
- **A flag that did nothing.** `--n` was ignored for `--csv` input: `make_points` loaded the whole file. The four
  `hw5 geonames` files first made (labels n=100000 and n=1000000, seeds 1 and 2) therefore all hold 2,000,000 points,
  and the taxi locate rows at the two sizes printed identical misses (36.40 / 28.39 / 21.00), which is how it showed.
  `make_points` now keeps the first `n` points (the files are written in a fixed shuffle, so a prefix is a random
  subset). The four files stay in `results/` and are indexed as 2,000,000-point runs. **Rule:** read the `n` of a
  row and compare two sizes before trusting a label. Earlier csv runs in other modes: the `--mode app` files predate the
  change; the change itself broke `--mode app --csv` until 2026-12-09 (decisions); no other csv run in `sim`, `hw` or
  `kd` mode was made.
- **Not a mistake, but a limit:** how large a simulated range query can be is bounded by memory, not by time (the
  trace of every access is kept). This is the second `bad_alloc` of the project (the first was side 0.1 at 1,000,000 points, "Separating the
  whole-cell shortcut from the layout").

## Step 5, hardware: real counters against the simulator

Measured 2026-11-23 on the PC (i5-10500, L1d 32 KiB, L2 256 KiB, L3 12 MiB), governor `performance`,
`kernel.perf_event_paranoid` = 1, pinned to CPU 2, `NullTracer` Release build. Command: `scripts/run_step5_hw.sh 2`
(`--mode both`: the simulator and the counters on the same tree and queries; baseline, compact, compact32 and tower32,
`arena` pools; locate, nn, erase and range; queries at stored points for the real sets, uniform for `uniform`; 200,000
operations per hardware repeat, median of 5; seeds 1 and 2, the table is their mean). Sets: uniform, GeoNames and NYC
taxi (a prefix of the file, `--n`), at 100,000 and 1,000,000 points; plus four GeoNames files at 2,000,000 points (see
below). Range boxes: side 0.001 (uniform, GeoNames) and 1e-6 (taxi; see "What went wrong in the first hardware run").
Files: `hw5 *` (16). Tables: `python3 -I scripts/hw5_table.py` (all sets; the uniform ones are below, the other sets
move the same way and are in the change table). "L1 sim" is the simulator's L1 misses per operation under the machine
model, "L1 hw" the counter's L1d load misses per operation; "tree accesses" is what the tracer counted.

**The four GeoNames files made first** (files `...2026-11-22T23-51-17`, `...23-56-39`, `...2026-11-23T00-02-02`,
`...00-07-24`) carry the labels n=100000 and n=1000000 but hold all 2,000,000 points (`--n` was ignored for csv input
then). They stay in `results/`, are read here as the set "geonames 2M", and share their label with the corrected
GeoNames files, so the Results tab would pool them: select by file, not by label.

### What the counters say

- **The layout gain is real on the hardware, at both sizes and on real data.** tower32 against the baseline, locate:
  45 to 49 percent fewer L1 misses (simulated 53 to 56), 21 to 27 percent less time at 100,000 points and 38 to 41
  percent at 1,000,000 (40 at 2,000,000). nn: 46 to 58 percent fewer L1 misses, 10 to 16 percent less time at 100,000
  and 26 to 31 at 1,000,000. Range: 44 to 77 percent fewer L1 misses and 21 to 63 percent less time (the largest on
  the taxi set at 1,000,000 points, 63). GeoNames and taxi look like uniform; the taxi range rows differ only because
  their box is smaller (1e-6).
- **The simulator predicts the L1 gain well, and the time gain follows it.** Simulated and measured L1 savings of
  tower32 are within 12 points for locate and erase and within 15 for nn at all sizes; in range the hardware saves
  more than the simulator at 1,000,000 points (69 and 77 percent against 57 and 65 on GeoNames and taxi).
- **The tower order helps the hardware more than the simulator predicts at 1,000,000 points.** On uniform locate the
  steps are 25, 35 and 49 percent (hardware) against 30, 43 and 55 (simulator) for compact, compact32 and tower32:
  compact and compact32 gain less on the hardware, tower32 recovers. At 100,000 points the order does not help L1 for
  locate, erase and range on the hardware (compact32 saves 50 percent, tower32 45; nn saves 37 and 51), but it still
  helps the time (289 to 255 ns on uniform locate).
- **The last-level misses fall much more than simulated.** tower32 removes 90 to 99 percent of the baseline's
  last-level misses at 100,000 points and 68 to 93 at 1,000,000 (65 at 2,000,000), against 41 to 79 in the simulator. A hardware
  prefetcher is the obvious suspect (the tower order puts a node's neighbours in the next line, which the simulator,
  with no prefetching, cannot reward); it was not tested.
- **The L1 gap.** Measured L1d load misses are 1.3 to 2.0 times the simulated ones at 100,000 points and 1.7 to 2.4 at
  1,000,000 (column "hw / sim"). It is not a fixed cost per operation: the difference grows with n (uniform locate,
  baseline: 11.6 more misses at 100,000 points, 29.1 at 1,000,000), and it is smallest for the compact32 layout at
  100,000 uniform points (1.28 to 1.49). The earlier "about 40 against 21" (`docs/measurement.md`) was the same gap. The cause is
  still not found. Candidates, none tested: the counter also counts the loads of the query array, the stack and the
  loop; loads that find their line already on its way to L1 may count as misses; the simulator models one 8-way L1
  with no prefetching and no other traffic.
- **Erase at 100,000 points does not follow the misses.** tower32 has 29 to 36 percent fewer L1 and about 90 percent
  fewer last-level misses than the baseline on this operation, and takes 5 percent less time on uniform, 2 on GeoNames
  and 3 percent *more* on taxi; at 1,000,000 points the time falls 22 to 25 percent. So at 100,000 points the erase is
  not limited by misses (the unlinking, 45 percent of an erase at this size, "Updates: which half is slow", and
  branches are what remain). This is the "hardware erase time at 100k contradicts the miss counts" item of the
  handoff, seen again on two more sets; still unexplained.

### Tables (uniform; mean of 2 seeds)

### uniform, n = 100,000

| op | layout | L1 sim | L1 hw | hw / sim | LLC sim | LLC hw | ns/op hw | tree accesses |
|---|---|---|---|---|---|---|---|---|
| locate | baseline | 22.2 | 33.8 | 1.52 | 4.0 | 1.62 | 324 | 80.4 |
| locate | compact | 15.4 | 22.2 | 1.44 | 2.7 | 0.29 | 332 | 71.4 |
| locate | compact32 | 12.4 | 17.1 | 1.37 | 1.8 | 0.03 | 289 | 71.4 |
| locate | tower32 | 9.8 | 18.6 | 1.89 | 1.7 | 0.11 | 255 | 71.4 |
| nn | baseline | 53.2 | 97.7 | 1.84 | 6.8 | 6.29 | 1079 | 166.3 |
| nn | compact | 45.6 | 75.3 | 1.65 | 4.2 | 1.62 | 1191 | 157.5 |
| nn | compact32 | 40.9 | 61.1 | 1.49 | 1.9 | 0.10 | 1048 | 157.5 |
| nn | tower32 | 31.8 | 47.5 | 1.49 | 2.1 | 0.16 | 951 | 157.5 |
| erase | baseline | 25.2 | 39.1 | 1.55 | 6.6 | 2.39 | 434 | 126.3 |
| erase | compact | 21.6 | 29.0 | 1.34 | 4.5 | 0.58 | 467 | 115.5 |
| erase | compact32 | 18.8 | 24.1 | 1.28 | 2.5 | 0.06 | 455 | 116.9 |
| erase | tower32 | 15.2 | 25.0 | 1.65 | 2.5 | 0.22 | 413 | 116.9 |
| range | baseline | 22.8 | 36.8 | 1.61 | 4.3 | 2.05 | 420 | 80.0 |
| range | compact | 16.9 | 26.1 | 1.54 | 3.3 | 0.51 | 419 | 72.4 |
| range | compact32 | 14.1 | 20.0 | 1.42 | 2.1 | 0.03 | 360 | 72.4 |
| range | tower32 | 11.1 | 20.5 | 1.86 | 2.0 | 0.12 | 333 | 72.4 |


### uniform, n = 1,000,000

| op | layout | L1 sim | L1 hw | hw / sim | LLC sim | LLC hw | ns/op hw | tree accesses |
|---|---|---|---|---|---|---|---|---|
| locate | baseline | 30.8 | 59.9 | 1.95 | 10.4 | 9.89 | 731 | 94.1 |
| locate | compact | 21.6 | 44.8 | 2.07 | 7.3 | 5.83 | 761 | 82.6 |
| locate | compact32 | 17.5 | 38.8 | 2.21 | 5.8 | 4.30 | 649 | 82.6 |
| locate | tower32 | 13.9 | 30.8 | 2.22 | 5.0 | 2.18 | 435 | 82.6 |
| nn | baseline | 69.6 | 147.9 | 2.12 | 26.6 | 27.02 | 1886 | 193.8 |
| nn | compact | 59.7 | 133.9 | 2.25 | 21.9 | 22.15 | 2184 | 182.4 |
| nn | compact32 | 53.9 | 119.7 | 2.22 | 17.2 | 17.49 | 1938 | 182.4 |
| nn | tower32 | 42.8 | 73.4 | 1.72 | 12.8 | 6.87 | 1386 | 182.4 |
| erase | baseline | 33.8 | 67.1 | 1.98 | 13.6 | 11.53 | 941 | 145.3 |
| erase | compact | 29.3 | 63.7 | 2.17 | 11.2 | 8.91 | 1092 | 131.7 |
| erase | compact32 | 25.8 | 59.7 | 2.31 | 8.8 | 7.58 | 1036 | 134.3 |
| erase | tower32 | 20.9 | 43.7 | 2.08 | 7.4 | 3.70 | 701 | 134.3 |
| range | baseline | 34.1 | 72.1 | 2.11 | 13.5 | 13.37 | 1121 | 98.8 |
| range | compact | 27.2 | 61.2 | 2.25 | 11.6 | 10.72 | 1191 | 90.0 |
| range | compact32 | 23.5 | 55.4 | 2.36 | 9.4 | 8.36 | 1015 | 90.0 |
| range | tower32 | 18.2 | 38.5 | 2.12 | 7.9 | 4.06 | 691 | 90.0 |


### Change against the baseline

Percent fewer L1 misses, simulated / measured, for each layout, then percent fewer last-level misses (tower32) and
percent less time (tower32, measured). Negative: more.

| set | n | op | compact | compact32 | tower32 | tower32 LLC sim / hw | tower32 time |
|---|---|---|---|---|---|---|---|
| uniform | 100,000 | locate | 31 / 34 | 44 / 50 | 56 / 45 | 56 / 93 | 21 |
| uniform | 100,000 | nn | 14 / 23 | 23 / 37 | 40 / 51 | 68 / 97 | 12 |
| uniform | 100,000 | erase | 14 / 26 | 25 / 38 | 40 / 36 | 63 / 91 | 5 |
| uniform | 100,000 | range | 26 / 29 | 38 / 46 | 51 / 44 | 53 / 94 | 21 |
| uniform | 1,000,000 | locate | 30 / 25 | 43 / 35 | 55 / 49 | 52 / 78 | 41 |
| uniform | 1,000,000 | nn | 14 / 9 | 23 / 19 | 39 / 50 | 52 / 75 | 26 |
| uniform | 1,000,000 | erase | 13 / 5 | 24 / 11 | 38 / 35 | 46 / 68 | 25 |
| uniform | 1,000,000 | range | 20 / 15 | 31 / 23 | 47 / 47 | 41 / 70 | 38 |
| geonames | 100,000 | locate | 30 / 36 | 43 / 57 | 54 / 48 | 57 / 96 | 27 |
| geonames | 100,000 | nn | 19 / 27 | 30 / 43 | 44 / 58 | 64 / 96 | 16 |
| geonames | 100,000 | erase | 14 / 25 | 24 / 37 | 38 / 35 | 63 / 91 | 2 |
| geonames | 100,000 | range | 23 / 31 | 31 / 53 | 46 / 54 | 60 / 97 | 29 |
| geonames | 1,000,000 | locate | 29 / 22 | 43 / 33 | 53 / 46 | 52 / 75 | 38 |
| geonames | 1,000,000 | nn | 19 / 15 | 29 / 25 | 42 / 48 | 52 / 77 | 30 |
| geonames | 1,000,000 | erase | 13 / 4 | 22 / 10 | 36 / 34 | 45 / 68 | 24 |
| geonames | 1,000,000 | range | 43 / 33 | 46 / 38 | 57 / 69 | 71 / 89 | 54 |
| taxi | 100,000 | locate | 30 / 36 | 43 / 53 | 53 / 48 | 57 / 95 | 24 |
| taxi | 100,000 | nn | 19 / 28 | 30 / 37 | 44 / 46 | 64 / 96 | 10 |
| taxi | 100,000 | erase | 14 / 22 | 23 / 37 | 37 / 29 | 62 / 90 | -3 |
| taxi | 100,000 | range | 32 / 31 | 37 / 43 | 51 / 57 | 63 / 99 | 31 |
| taxi | 1,000,000 | locate | 29 / 23 | 43 / 33 | 53 / 47 | 52 / 75 | 38 |
| taxi | 1,000,000 | nn | 19 / 14 | 29 / 24 | 42 / 49 | 52 / 77 | 28 |
| taxi | 1,000,000 | erase | 13 / 4 | 22 / 9 | 35 / 34 | 45 / 68 | 22 |
| taxi | 1,000,000 | range | 53 / 42 | 55 / 47 | 65 / 77 | 79 / 93 | 63 |
| geonames 2M | 2,000,000 | locate | 29 / 19 | 43 / 29 | 53 / 45 | 52 / 74 | 40 |
| geonames 2M | 2,000,000 | nn | 19 / 9 | 29 / 19 | 42 / 46 | 50 / 74 | 31 |
| geonames 2M | 2,000,000 | erase | 13 / -2 | 23 / 4 | 36 / 33 | 43 / 65 | 25 |
| geonames 2M | 2,000,000 | range | 49 / 35 | 51 / 39 | 62 / 74 | 71 / 90 | 58 |

**Does not show.** *Counter coverage:* the CPU has fewer counters than the six events asked for, so the kernel
multiplexes them: every event was counting for about 83 percent of the time (cycles, 65 percent) and the values are
scaled up (`min_running` in the files). The five repeats of a configuration agree within about 2 percent, but the
scaling is an assumption. *Loads:* the L1d load counter reads 3 to 4 times as many loads per operation for the three
compact layouts as for the baseline (for example GeoNames locate 121 against 411) while the tracer counts fewer
accesses and the time falls; I do not understand this and do not use the counter. *Scope:* one machine, 2 seeds, 2D,
four operations (insert not run), the real sets are subsets of one file each, taxi boxes are not the same query as the
other sets' (1e-6 against 0.001 of the domain), and range rows depend on how many points the box returns. *Timing:*
`performance` governor; I did not check what else ran on the machine. The simulated columns of this
table come from `--mode both` and use the machine model; the 4 percent run-to-run noise of the simulator
applies (an arena base address moves the set mapping), so differences below 5 percent are nothing.

## The skip quadtree against PCL's octree

Measured 2026-11-24 on the PC (`khang-tran-pc`, i5-10500, governor `performance`, `perf_event_paranoid` 1), pinned to CPU 2,
`--mode kd`, tower32 (shortcut on, `bulk_build`) against nanoflann (leaf 20) and PCL 1.14.1 `OctreePointCloudSearch`.
Command: `scripts/run_pcl.sh 2`; tables: `python3 -I scripts/pcl_table.py [data|uniform]`. Files: `pcl kd data|uniform seed
1|2` (7 distributions, 100,000 and 1,000,000 points each; 4 files) and `pcl depth *` (13 files). Tables below are the mean of
the two seeds, queries taken from the data, 1,000,000 points, unless stated. Memory of each command was capped at 4 GB.

**Question.** How does a widely used octree library, PCL's, compare with the skip quadtree, as nanoflann did?

**What was compared.** PCL has an octree and no quadtree (the `2d` module is for images). The 2D points are put in with
z = 0, so each branch uses 4 of its 8 child slots; that costs PCL some memory but is how its users would index planar data.
PCL points are float32, so every coordinate and query is quantised to its top 24 bits (`x >> 8`, exact in a float): a box or
ball may take in points up to 255 units (6e-8 of the domain) beyond its edge. In the 50 sampled box and ball queries per
scenario, PCL's count differed from nanoflann's in 0 to 2 percent of the cases at 100,000 points (uniform 0) and up to 5 percent
at 1,000,000 points on clustered sets (summed over scenarios: uniform 2, clustered 27, gaussian 35, exponential 58, grid 0, ring
14, zipf 34), always from this edge; the skip quadtree has 0 mismatches against nanoflann in these runs. PCL has no call that removes one
point, so `erase` finds the leaf, takes the index out and drops the voxel if it is empty; `insert` appends to its cloud (the
cloud keeps dead entries). The depth is the octree's one parameter (the leaf voxel is 2^(24 - depth) wide); the automatic
choice gives about 20 points per leaf **if the points were spread evenly**: depth 6 at 100,000 and 8 at 1,000,000.
Decision 2026-11-24.

**Times**, ns per operation, skip quadtree (sqt) / nanoflann (kd) / PCL at the automatic depth 8:

| set | locate | nn | box side .01 | box side .1 | ball diam .01 | erase+insert pair |
|---|---|---|---|---|---|---|
| uniform | 446 / 453 / 1,903 | 848 / 453 / 1,895 | 4,112 / 3,434 / 5,109 | 48,816 / 142,420 / 236,319 | 4,597 / 2,844 / 5,808 | 799 / 572 / 258 |
| clustered | 463 / 498 / 38,259 | 941 / 500 / 38,098 | 32,263 / 74,634 / 104,184 | 54,087 / 1,245,903 / 1,190,426 | 37,744 / 55,205 / 112,147 | 839 / 616 / 508 |
| ring | 487 / 502 / 55,487 | 985 / 498 / 55,327 | 15,269 / 62,405 / 74,492 | 28,506 / 610,782 / 575,186 | 19,824 / 49,404 / 78,231 | 875 / 596 / 662 |
| zipf | 481 / 501 / 60,750 | 924 / 497 / 61,081 | 39,226 / 102,267 / 150,890 | 56,722 / 1,681,574 / 1,509,760 | 45,304 / 75,774 / 163,023 | 833 / 622 / 647 |

The other sets (gaussian, exponential, grid) and the 100,000-point sizes are in `pcl_table.py`'s output and follow the same
pattern. Time of PCL divided by the skip quadtree's, at 1,000,000 points (the large locate and nearest-neighbour
ratios on clustered sets come from the automatic depth, see below):

| | locate | nn | box .01 | box .1 | ball .01 | ball .1 | update pair |
|---|---|---|---|---|---|---|---|
| uniform, grid | 4.3 | 2.2 | 1.2 to 1.3 | 4.8 to 5.0 | 1.3 | 3.5 to 3.6 | 0.32 to 0.33 |
| gaussian, exponential | 15 to 43 | 7 to 21 | 1.7 to 2.4 | 7 to 11 | 1.6 to 2.3 | 5 to 9 | 0.30 to 0.43 |
| clustered, ring, zipf | 83 to 126 | 40 to 66 | 3.2 to 4.9 | 20 to 27 | 3.0 to 4.0 | 16 to 20 | 0.6 to 0.78 |

- **At 1,000,000 points PCL is slower than the skip quadtree on every query, at the automatic depth, on every set; it is
  faster only at updates and builds.** At 100,000 points on uniform and grid it is level with the quadtree on boxes and
  balls (0.74 to 1.06 times its time; slower on locate, 5.4, and nearest neighbour, 2.4). Against nanoflann PCL is slower on
  locate, nearest neighbour, small boxes and balls; on large boxes it is 1.7 times slower on uniform and level on the clustered
  sets (0.90 to 1.03 times nanoflann's time at box .1).
- **Large boxes: PCL behaves like nanoflann, not like the quadtree.** Its `boxSearch` only tests whether a voxel overlaps the
  box; it has no "wholly inside, report everything" step, and it copies each leaf's index vector before testing every
  point in it. So the whole-cell shortcut (`docs/shortcut.md`) is what separates the quadtree from both libraries on
  large boxes: 2.9 to 30 times faster than nanoflann at box .1, 4.8 to 27 times faster than PCL.
- **The automatic depth is wrong for clustered data.** Locate and nearest neighbour take 38 to 61 microseconds on clustered, ring
  and zipf (against 1.9 on uniform) because a fixed-depth octree puts thousands of points in each dense leaf and scans them. A
  depth sweep (`pcl depth *`) fixes locate (2.0 to 2.1 microseconds at depth 12, still 4.4 times the quadtree's 0.46) but
  makes boxes much worse, since a deeper tree visits more voxels per box: box .1 on clustered goes from 1.3 ms (depth 8) to 2.0
  (10), 7.6 (12) and 16.7 ms (14), build from 72 to 246 ms and memory from 22 to 217 bytes per point. **No depth makes PCL
  competitive with the quadtree on a clustered set**: the best of each operation over the swept depths is still 4.3 to
  4.4 times the quadtree's time for locate, 2.8 to 4.5 times for box .01 and 20 to 25 times for box .1 (clustered, zipf, ring). The skip quadtree needs no parameter for this.
- **Uniform data, depth swept** (6 to 10): locate 11.7 microseconds at 6 down to 1.6 at 9; box .1 157 microseconds at 6 up to 1,105 at 10; box .01 5.1
  at 7 and 8; at its best depth for each operation PCL is 1.2 times the quadtree's time for box .01 and ball .01, 3.2 times for
  box .1 and 3.6 times for locate. The
  automatic depth is not the cause of PCL's lag on uniform data.
- **Where PCL wins: updates and builds.** An erase-insert pair costs 258 ns on uniform (quadtree 799, nanoflann 572): a fixed-depth
  octree has no balancing, no towers and no key order to maintain; at depth 10 on clustered sets it is 255 to 287 ns. Build is
  121 ms against 253 (quadtree) and 198 (nanoflann) at 1,000,000 uniform points, and 72 to 83 ms on the clustered sets (at the
  automatic depth). Memory (the octree plus its float cloud, from `mallinfo2`): 22 to 28 bytes per point against 56 for the quadtree;
  nanoflann reports 14 (its index only; its caller's array of 16-byte points is not counted, so about 30 in all).
- **Misses (hardware counters, uniform, 1,000,000 points, queries from the data), per operation: L1d load misses / last-level load
  misses, quadtree | nanoflann | PCL.** Locate 32.7 | 58.0 | 108.4 / 2.3 | 9.0 | 17.1; box .01 280 | 374 | 507 / 53 | 85 | 116;
  box .1 5,951 | 17,279 | 24,274 / 1,041 | 3,885 | 6,036. The quadtree has the fewest misses at every operation and PCL the
  most, in the same order as the times. On clustered data PCL's locate misses are 2,850 L1 and 428 last-level at the automatic depth.

**Does not show.**
- PCL's other octree classes (`OctreePointCloudPointVector`, `OctreePointCloudSingleOctree`, the double-buffer
  `Octree2BufBase`) and its kd-tree (FLANN) were not run; only `OctreePointCloudSearch` with its default leaf container.
- It is the octree used as a quadtree (z = 0, 4 of 8 slots used). A 3D point set would use all 8; not run (3D is simulated only here).
- Float32 and the 24-bit quantisation are part of PCL's interface, and they make its answers slightly different (the edge counts
  above), not slower or faster by a known amount.
- A leaf-size sweep for nanoflann was not repeated (leaf 20 as in the `step2` runs). The depth sweep is seed 1, one query mode,
  1,000,000 points, and only the sets named; the depths were chosen by hand.
- No simulated misses for PCL: it cannot be traced (it is not our tree), so there is no simulator figure to compare with the
  measured one. The update comparison measures our `erase` helper over PCL's API, not a PCL call.
- The 100,000-point sizes and the `uniform` query mode agree in direction with the table above (`pcl_table.py uniform`;
  nearest neighbour is 1.6 to 15 times the quadtree's there because uniform queries hit empty space).

## The advantage of 2026-11-11 on the PC: the machine, not the code

**Question.** The 1,000,000-point comparison of 2026-11-11 ("The comparison at 1,000,000 points", laptop) looked better for
the quadtree than the PC's later runs: locate 0.73 against about 1.0, small boxes 0.99 against 1.2, and large boxes
0.27 against 0.34 on uniform points. Did the code change, or the machine?

**Control.** Built the tree at commit `c071736` (the last code commit before the 2026-11-11 files) in a separate worktree
and ran it on the PC next to the current binary: `sqt_bench --mode kd --variant tower32 --alloc arena --n 1000000
--dist D --query-mode data --kd-leaf 20 --pin 2 --seed 1` (the current one with `--pcl off`), D = uniform and clustered.
Files: labels `cmp old D` and `cmp new D`, 4 files. Time of the quadtree over nanoflann's:

| query | laptop, 2026-11-11 (mean of 2 seeds) | PC, binary of 2026-11-11 | PC, current binary |
|---|---|---|---|
| uniform, locate | 0.73 | 1.00 | 1.02 |
| uniform, nearest neighbour | 1.63 | 1.93 | 1.85 |
| uniform, box 0.01 | 0.99 | 1.19 | 1.18 |
| uniform, box 0.1 | 0.27 | 0.34 | 0.34 |
| uniform, ball 0.1 | 0.45 | 0.54 | 0.54 |
| clustered, locate | 0.87 | 1.01 | 0.94 |
| clustered, nearest neighbour | 1.72 | 1.92 | 1.96 |
| clustered, box 0.01 | 0.53 | 0.72 | 0.43 |
| clustered, box 0.1 | 0.06 | 0.06 | 0.05 |
| clustered, ball 0.1 | 0.08 | 0.08 | 0.07 |

- **The old code on the PC gives the new numbers.** The two PC columns agree within noise on every row but one: the
  clustered box 0.01 went from 0.72 to 0.43, which is the occupied-cell rule of 2026-11-22. So later code changes did not
  take the advantage away; the machine did.
- **What shrank on the PC:** locate (0.73 to 1.0), small boxes (0.99 to 1.2) and large uniform boxes and balls (0.27 to
  0.34 and 0.45 to 0.54). The large clustered boxes kept their win (0.05 to 0.06), because that is the whole-cell
  shortcut ("Separating the whole-cell shortcut from the layout").
- **Likely cause, not tested:** the laptop (i3-1005G1) has a 4 MiB last-level cache and the PC (i5-10500) 12 MiB. The
  kd-tree's search misses the cache more as the data outgrows it, so a larger cache helps the kd-tree more than the
  quadtree, which fits the pattern (the cache-dependent rows shrank, the shortcut row did not).

**Does not show.** One seed and two distributions on the PC. The machines differ in more than cache size (core,
clock, memory), so the cache explanation is not separated from the rest. The laptop column is the mean of the ratios of
two seeds from the older files. The control binary and the current one are not the same compiler run.

## Why fewer misses did not make the quadtree faster

**Question.** At 1,000,000 points tower32 takes far fewer cache misses than nanoflann (findings "Step 5, hardware"), yet
it is no faster on locate and slower on nearest neighbour. Where does the time go?

**Command.** `sqt_bench --mode profile --n 1000000 --dist uniform --kd-leaf 20 --pin 2 --seed 1` under `ulimit -v 4000000`
(and `--dist clustered`). Queries are 20,000 stored points; each figure is the median of 5 passes, per query. Files:
labels `profile uniform` (`results/khang-tran-pc-2026-11-25T00-27-11.json`; two repeats of the same command were deleted
on 2026-12-10) and `profile clustered`. The level-0 tree has 22 skip levels above it, with mean leaf depth 10.68 (max 14)
on uniform and 13.17 (max 17) on clustered.

| uniform, per query | ns | instructions | cycles | IPC | branch misses | L1d misses | dTLB misses | last-level misses |
|---|---|---|---|---|---|---|---|---|
| locate, tower32 | 456 | 2,588 | 2,292 | 1.13 | 10.8 | 29.0 | 3.4 | 2.0 |
| locate, nanoflann | 448 | 1,799 | 2,094 | 0.86 | 14.2 | 62.3 | 13.5 | 9.4 |
| nearest neighbour, tower32 | 857 | 4,502 | 3,786 | 1.19 | 27.5 | 49.4 | 5.5 | 3.9 |
| nearest neighbour, nanoflann | 451 | 1,813 | 2,045 | 0.89 | 13.6 | 63.4 | 15.3 | 9.6 |

- **Misses are fewer, instructions are more.** About 2 times fewer L1 misses and 4.5 times fewer last-level misses on
  locate, but 1.44 times the instructions on locate and 2.48 times on nearest neighbour. The kd-tree runs at 0.86 to
  0.89 instructions per cycle (stalled on memory), the quadtree at 1.13 to 1.19.
- **The arithmetic.** cycle ratio = instruction ratio x (kd IPC / quadtree IPC): locate 1.44 x 0.76 = 1.09 (measured
  2,292 / 2,094 = 1.09; wall clock 456 / 448 = 1.02); nearest neighbour 2.48 x 0.75 = 1.86 (measured 1.85; wall clock
  1.90). The cache advantage is worth about 1.3 times in IPC; the quadtree needs fewer than about 1.3 times the
  kd-tree's instructions to win, and it is at 1.44 and 2.48.
- **Clustered:** locate 500 ns against 488, nearest neighbour 941 against 482, same pattern (file `...T00-27-25`).
- **Run to run:** the quadtree's locate was 456, 474 and 464 ns, nearest neighbour 857, 877 and 852 ns; nanoflann's
  448, 449, 448 and 451, 447, 447.

**Scratch experiments (not in the repository).** On copies of the header, in a separate scratch run of the same
measurement (as-built locate 394 ns there against 456 in the mode, so compare within a list): a locate that descends
level 0 only from its root returned the same answers as `contains` on 40,000 queries and took 158 ns and 639 instructions
(uniform; 187 ns on clustered), against 394 ns and 2,228 instructions for the real one and 458 ns for nanoflann. A
nearest neighbour without the skip-level walk took 1,307 ns (the walk's first candidate prunes the search); a
depth-first search with a fixed array as stack took 688 ns against 829 as built, still 1.5 times nanoflann's 451, and
returned the same distances as nanoflann on 20,000 queries. Level 0 alone is a compressed quadtree, not the skip
quadtree, so these show what the skip levels cost on this data, not a result for the structure.

**Read from the code, not measured:** locate passes one point as both ends of the query, so each step computes the
quadrant and the cell test twice; node references go through a chunked pool (two dependent loads); a child is loaded
before its cell can be tested ("Head reads of nodes the search does not enter"); the nearest-neighbour search allocates
a heap per query and starts from the first non-empty child.

**Does not show.** One machine; the counters are multiplexed and the cycle counts imply clock rates above the CPU's
4.5 GHz maximum, so cycles and IPC are overcounted by an unknown amount (ns is reliable). Coordinates are integers on a
2^32 grid, so a compressed quadtree is at most 32 deep; whether the skip levels pay on adversarial data (points at
geometrically shrinking spacing) is not tested. The kd-tree's "locate" is a nearest search that must return distance
0, because nanoflann has no exact lookup, which favours the quadtree a little. The scratch variants above cannot be
reproduced from the repository.

## Van Emde Boas order: what-if at three sizes

Measured 2026-11-30 on the laptop, after `docs/cache-analysis.md` was written; the proofs are there, the numbers here.
`--mode layout` rewrites the recorded trace of the baseline tree as if the nodes sat in another order (so these show
what a layout could gain, not that a real tree reaches it; `docs/architecture.md`, "Trying a layout before building
it"). Uniform points, `arena`, `locate`, seed 1, `--node-size 16/32`, ideal cache M = 1 MiB unless the row says
otherwise. No result file (`--out ''`), as for the earlier layout findings.

```
sqt_bench --n 100000  --alloc arena --mode layout --layout built,dfs,veb,tower-dfs,tower-veb --B 256,1K,4K --M 32K,1M --node-size 16/32 --out ''
sqt_bench --n 1000000 --alloc arena --mode layout --layout built,dfs,veb,tower-dfs,tower-veb --B 256,1K,4K --M 1M --node-size 16/32 --sim-queries 10000 --out ''
sqt_bench --n 4000000 --alloc arena --mode layout --layout dfs,tower-dfs,tower-veb --B 256,1K,4K --M 1M --node-size 16/32 --sim-queries 5000 --out ''
```
(the same with `--node-size 64` for the 64-byte rows quoted below; the n = 100,000 runs repeat the table of "What-if
layouts" and agree with it.) Misses per locate:

| n | order | B = 256 | B = 1,024 | B = 4,096 |
|---|---|---|---|---|
| 100,000 | dfs / veb | 5.73 / 5.52 | 4.66 / 4.76 | 4.21 / 4.56 |
| 100,000 | tower-dfs / tower-veb | 3.62 / 3.63 | 3.21 / 3.08 | 2.98 / 2.63 |
| 1,000,000 | dfs / veb | 11.81 / 12.06 | 9.45 / 10.08 | 8.43 / 9.27 |
| 1,000,000 | tower-dfs / tower-veb | 7.55 / 8.02 | 6.35 / 6.04 | 5.91 / 5.03 |
| 4,000,000 | dfs / tower-dfs / tower-veb | 15.33 / 9.82 / 10.45 | 12.17 / 8.19 / 8.41 | 10.93 / 7.60 / 6.32 |

- **vEB order inside a level does not beat depth-first order.** At M = 1 MiB it is within 10 percent either way; at
  M = 32 KiB it is worse by 3 to 34 percent for B >= 256 (n = 100,000: 12.41 `dfs` against 16.60 `veb` at B = 4,096).
  Proved in `docs/cache-analysis.md` (Theorem 2): a layout that keeps the levels apart touches a block per level, so no
  order inside a level can make the cost O(log_B n).
- **vEB order over the towers (`tower-veb`) against `tower-dfs`:** level or slightly worse at B = 256 (0 to +6 percent) and mixed at
  B = 1,024 (-5 to +3 percent), then 12, 15 and 17 percent better at B = 4,096 for n = 100,000,
  1,000,000 and 4,000,000. The gain grows slowly with n and stays far below the factor an ideal vEB order gives. At
  M = 32 KiB and n = 100,000, B = 4,096 it is -10 percent (64-byte nodes) and -17 percent (16/32-byte nodes).
- **Reading.** `docs/cache-analysis.md` explains the size of the gain: a tower is up to `s (L+1)` bytes (about 700 at a
  million points), so a block of a few KB holds a handful of towers and not a subtree; a bound that beats the trivial
  one needs B of the order of 240 KB (Proposition 4). The second reason given there, that the ideal cache holds the
  heavy top of the tree, was not isolated.

**Does not show.** A real vEB-ordered tree (only the baseline's trace rewritten), one distribution (uniform), one
machine model, the simulator and not the counters, sizes above 4,000,000. The proofs are the builder's and unreviewed.

## Docker image: same simulated misses; the machine model's noise is ASLR

Measured 2026-12-08 on the PC (`khang-tran-pc`, i5-10500), image `sqt:dev` built at commit 6f5d42b (`docs/docker.md`).
No new result file: the checks rerun existing files and write to temporary directories.

```
docker compose run --rm bench scripts/docker_check.sh results/khang-tran-pc-2026-11-22T23-41-12.json
scripts/docker_check.sh                      # host build/sqt_bench sweep, then the same file checked in the image
for i in 1 2 3; do build/sqt_bench --mode sim --n 10000 --dist uniform --alloc arena --variant baseline --op nn --out ''; done
setarch -R build/sqt_bench ...               # the same, address-space randomisation off (twice)
```

- **The image gives the owner's simulated misses exactly.** All 16 runs of the `hw5 uniform n=100000 seed 1` file
  (baseline, compact, compact32, tower32; locate, nn, erase, range) have the same access count and the same misses
  in all four ideal-cache models (B = 64 and 4K, M = 32K and 1M), to the last printed digit; so do the 8 runs of the
  host-against-image sweep (uniform and clustered, n = 10,000 and 100,000, baseline and tower32, nn).
- **The machine model is not reproducible, even on one host.** Three identical host runs of baseline nn at n = 10,000
  gave L2 misses per operation 19.86, 19.83 and 19.93; L1 (36.39) and L3 (0.39) did not move. With `setarch -R` two
  runs gave 19.83 both times. The arena is page-aligned but its virtual address changes with ASLR, and the simulated
  L2 (256 KB, 4-way, 1,024 sets) takes set bits 6 to 15, above the 4 KB page offset, so the set mapping changes from
  run to run. L1 (64 sets) indexes within the page offset. This is the cause of the "4 percent run-to-run noise of
  the simulator" quoted in decisions 2026-11-22 and in "Step 5, hardware": in the image check, L2 differed by up to
  4 percent (clustered baseline nn, n = 100,000: 2.56 against 2.66) while every ideal-cache number was identical.
- **Counters in the container are of the same size as on the host** (uniform locate, n = 100,000, arena): L1d misses
  per operation 18.7 against 18.6 for tower32, 36.6 against 32.0 for baseline; one run each, no repeats beyond the
  three inside `sqt_bench`.

**Does not show.** That another machine reproduces the ideal numbers (only this PC was used, natively and in the
image); why L3 did not move in these runs (its index also crosses the page offset; the tree may fit or the sets may
not conflict); whether the baseline's 15 percent higher L1d count in the container is the container or run-to-run
variation (no repeated runs). Simulated machine-model numbers in earlier findings carry this noise; ideal-cache
numbers do not.
