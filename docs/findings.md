# Findings

Measured results that guide the design, with the conditions they were measured under. Each entry says what was
run, what came out, and what it does and does not show. Hypotheses are marked as such.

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
| 16/32 | built | 7.2 | 6.80 | 6.44 | 7.59 | 9.24 | 17.17 | 2.54 |
| 16/32 | bfs | 7.2 | 7.26 | 6.77 | 6.70 | 6.68 | 20.34 | 2.26 |
| 16/32 | dfs | 7.2 | 7.07 | 5.64 | 4.49 | 4.06 | 18.58 | 2.50 |
| 16/32 | veb | 7.2 | 7.39 | 5.43 | 4.62 | 4.41 | 18.81 | 2.55 |
| 16/32 | tower-dfs | 7.2 | 5.19 | 3.70 | 3.16 | 2.93 | 13.49 | 2.25 |
| 16/32 | tower-veb | 7.2 | 5.23 | 3.63 | 3.06 | 2.61 | 12.93 | 2.35 |

- With 64-byte nodes at B = 64 no order changes anything (9.65 for all), as expected: one node, one block.
- Grouping the copies of a cell across skip levels (tower orders) is the largest single effect once blocks are
  larger than a node: at 64/64 and B = 4K, 10.56 falls to 3.97 to 4.43. Plain depth-first and van Emde Boas order
  help less (6.4 to 6.9); breadth-first does not help. This supports hypothesis 1 (the `down` hop).
- Smaller nodes (16-byte leaves, 32-byte internal) cut the footprint from 20.8 to 7.2 MB and the machine's
  last-level misses from 4.78 to about 2.3, without any ordering. Together with a tower order, L1 misses fall from
  20.75 to 12.9 to 13.5.
- At small node sizes the order can hurt: `bfs` at 16/32 raises machine L1 misses (20.34 against 17.17 for the
  allocation order), so the order has to be chosen, not assumed.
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
