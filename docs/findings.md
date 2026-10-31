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
