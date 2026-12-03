# Making the skip quadtree cache-efficient: draft report

**Contents**

- [Abstract (draft)](#mqkac7mnvsq.439)
- [1. Introduction](#mqkac7mnvsq.1291)
- [2. Background](#mqkac7mnvsq.2206)
- [3. What we built](#mqkac7mnvsq.3297)
  - [3.1 The algorithm and the layout, in general](#mqkac7mnvsq.49924)
  - [3.2 The tree and its variants](#mqkac7mnvsq.3314)
  - [3.3 The whole-cell shortcut](#mqkac7mnvsq.4021)
  - [3.4 Tools](#mqkac7mnvsq.5163)
- [4. Analysis: running time and cache cost](#mqkac7mnvsq.32675)
- [5. Method](#mqkac7mnvsq.5434)
- [6. Results](#mqkac7mnvsq.6901)
  - [6.1 The layout, simulated](#mqkac7mnvsq.6912)
  - [6.2 The layout, on the hardware](#mqkac7mnvsq.7690)
  - [6.3 Against a kd-tree](#mqkac7mnvsq.8942)
  - [6.4 Why fewer cache misses did not make the quadtree faster](#mqkac7mnvsq.39149)
  - [6.5 Against PCL's octree](#mqkac7mnvsq.23930)
  - [6.6 Updates](#mqkac7mnvsq.10002)
  - [6.7 3D](#mqkac7mnvsq.10829)
  - [6.8 Things that did not work](#mqkac7mnvsq.11229)
- [7. Discussion and limits](#mqkac7mnvsq.11502)
- [8. Future work](#mqkac7mnvsq.12679)
- [9. How to use the app](#mqkac7mnvsq.13045)
  - [9.1 Install and start](#mqkac7mnvsq.13067)
  - [9.2 The five tabs](#mqkac7mnvsq.14082)
  - [9.3 Experiments from the command line](#mqkac7mnvsq.16715)
  - [9.4 Reading a result](#mqkac7mnvsq.17614)
- [10. Use of AI in this project](#mqkac7mnvsq.57652)

## Abstract (draft)

Three layout changes, built as tree variants next to the paper's structure, cut the cache misses of a skip quadtree: references that say whether they point to a leaf (16-byte leaves), 32-byte nodes, and a relayout that puts the copies of a cell (its tower) side by side. Together they remove 53 to 56 percent of the simulated L1 misses of a point location and 45 to 49 percent of the measured ones, and make a location 21 to 27 percent faster at 100,000 points and 38 to 41 percent faster at 1,000,000. Against a kd-tree (nanoflann) the quadtree is still 2.6 to 3.8 times slower at nearest neighbour and 5 to 6.5 times slower at erase, but a whole-cell shortcut makes large range queries about 3 to 25 times faster on clustered and real data. PCL's octree, tried as a second baseline, is slower than the quadtree on every query at 1,000,000 points and faster only at updates. In 3D the compaction gives the whole gain and the tower order adds almost nothing. We also prove that the tower layout touches O(log(n/B)) blocks of B bytes per point location on evenly spread points, tight for that layout, and that no order inside the skip levels reaches O(log\_B n).

## 1. Introduction

The project asked four questions:

1. Where do the cache misses of a skip quadtree come from?
2. How much can a better memory layout remove, and does the saving show on real hardware?
3. How does the result compare with a kd-tree, the structure a practitioner would otherwise use?
4. Does it hold on real point sets, under updates, and in 3D?

Contributions: a baseline implementation with an access tracer, a cache simulator and hardware counters; five variants of the tree (four layouts and a lazy erase) and a what-if tool for layouts that were not built; a proof of the tower layout's cache bound; a comparison against nanoflann and PCL's octree on generated distributions and two real point sets (GeoNames, NYC taxi); and a web tool to look at all of it.

**The research path, in order.** Each step answered a question that the previous one raised. The rest of the report gives the detail; the last column names the section of `docs/findings.md` that holds the command, the result files and what the numbers do not show.

| # | Question | What we tried | What we found | Findings section |
| --- | --- | --- | --- | --- |
| 1 | Where do the misses of a search come from? | the baseline with an access tracer and a cache simulator; nodes placed by `malloc`, in allocation order (`arena`) and at random (`scatter`) | about two misses per skip level until a level fits in the cache; the hop through `down` is the main cost; leaves cause 6.2 of 20.75 L1 misses | Baseline: where the misses of one point location come from; Head reads of nodes the search does not enter |
| 2 | What would another order or node size gain, before building it? | the what-if tool: `bfs`, `dfs`, `veb`, `tower-dfs`, `tower-veb`, several node sizes | smaller nodes and keeping a cell's copies together pay; the order inside a level matters little | What-if layouts: ordering and node size |
| 3 | Smaller references and leaves | `compact` (tagged 32-bit references, 16-byte leaves) | 20.75 to 14.33 L1 misses per locate | Compact tree, stage 1 |
| 4 | Smaller nodes, then tower order | `compact32` (32-byte nodes), `tower32` (`relayout()`) | 11.49, then 9.10 | Compact32 and tower32 |
| 5 | Does the order survive updates? | placing a new cell next to its copy at insert time (no gain, removed); a relayout every X·n updates; a one-pass `bulk_build` | the order wears slowly; a rebuild pays only when searches are frequent; `bulk_build` gives the same tree 5 to 8 times cheaper | How fast the tower layout degrades under updates; How often to relayout; Building the tower layout in one pass; Rebuilding with `bulk_build` |
| 6 | How does it compare with a kd-tree? | nanoflann at 100,000 and 1,000,000 points, leaf size tuned, nine distributions | the kd-tree wins nearest neighbour and small queries; large boxes were slow | Against a kd-tree (nanoflann), 100,000 points; Tuning the kd-tree's leaf size; Five more point distributions |
| 7 | Why were large boxes slow? | a branch-free reporting walk (kept); a branch-free boundary walk for small queries (no gain, reverted); the whole-cell shortcut over Morton order, with an overlay that survives n/64 updates | mispredicted branches, then dependent loads; the shortcut makes large boxes 3 to 25 times faster | Why large range queries were slow; Reporting a whole cell as one run of the Morton order; Small queries; Updates and the sorted points |
| 8 | Does the paper's own range search do better? | the paper's ball query and its critical-square search, in all variants | same answers, more nodes read at these sizes | Range queries: the box, the paper's ball, and the paper's critical-square search |
| 9 | Why are updates slower, and does a lazy erase help? | erase and insert timed apart; `tombstone32` | the erase is the slow half; the tombstone saves 30 to 35 percent and taxes later queries | Updates: which half is slow; The tombstone variant |
| 10 | Is the large-box win the layout or the shortcut? | the shortcut as a switch (`--shortcut off`) | the shortcut | Separating the whole-cell shortcut from the layout |
| 11 | Does it hold on real data? | GeoNames and NYC taxi pickups with application workloads; the shortcut's rule fixed to count occupied cells | the kd-tree wins nearest neighbour; the quadtree wins large windows once the rule fires on a city | A real point set: GeoNames; A second real point set: NYC taxi pickups; Why the taxi windows did not win |
| 12 | More distributions, 3D, real counters | simulated sweeps on five more distributions and in 3D; hardware counters on four layouts | the layout gain holds and shows on the hardware; in 3D the tower order adds nothing | Step 5: miss sweeps on five distributions, and 3D; Step 5, hardware |
| 13 | A second library | PCL's octree in the kd comparison | slower on every query at 1,000,000 points, faster at updates | The skip quadtree against PCL's octree |
| 14 | Why are fewer misses not faster? | counters per query (`--mode profile`); the 2026-11-11 binary rerun on the PC | the quadtree runs more instructions; the machine, not the code, changed the earlier result | Why fewer misses did not make the quadtree faster; The advantage of 2026-11-11 on the PC |
| 15 | Can the cache cost be O(log\_B n)? | van Emde Boas orders in the what-if tool at three sizes; a proof of the tower layout's bound | not for this structure at the block sizes we measure; the variant was not built | Van Emde Boas order: what-if at three sizes; `docs/cache-analysis.md` |

## 2. Background

- **The structure.** A compressed quadtree over integer points on a 2^32 grid, plus a stack of sparser copies (skip levels). A cell in level i is also in level i-1 and points down to its copy. A search starts at the sparsest level and goes down.
- **Where we differ from the paper.** Our range query uses the skip levels once to find the smallest stored cell that contains the box, then walks level 0, so it has no O(log n + eps^(1-d)) bound. The nearest-neighbour query is a simplified one (the arXiv v1 has none).
- **Cache model.** Two views: the ideal-cache model (block size B, cache size M) and a model of the machine's L1/L2/L3 (set-associative, 64-byte lines).
- **Related work.** Skiplists with Foresight (Cory, Sulimany, Petrank, 2026) store the successor's key in a node to avoid loading it; our reference tag is a lighter form. dminor/skip-quadtree (2013) is a static, pointer-based implementation, not measured.

**Why the reference tag is lighter.** Both ideas let a search learn something about the next node without loading it. Foresight does this by copying the successor's key into the node, which costs space for a whole key in every node. Our tag is one bit inside each reference that says whether the target is a leaf. That bit is enough to choose between the 16-byte leaf and the larger internal node before the access, so the leaf is never touched just to find out what it is. It also leaves no copy to keep in step when the structure changes, and it lets us drop the `parent` and `level` fields, which is what makes the 16-byte leaves and, later, the 32-byte nodes possible.

## 3. What we built

### 3.1 The algorithm and the layout, in general

This section says what the data structure does and what a memory layout is, before the variants (3.2) and the analysis (section 4). The algorithm is the paper's; where something is ours, it says so.

**What is stored.** Points on a 2^32 by 2^32 integer grid. A *cell* is an aligned square of side 2^k, stored as its lowest corner and k. The compressed quadtree of a point set keeps only the cells that matter: the root, and every cell whose points lie in at least two of its four quadrants. A chain of cells with one non-empty quadrant is skipped. Every internal node therefore has at least two children, and the tree has O(n) nodes whatever the distribution of the points.

**The skip levels.** The skip quadtree is a stack of such trees. Level 0 holds all n points. A point of level i-1 is kept on level i with probability 1/2, so level i holds about n/2^i points and there are about log2 n levels. A cell that exists on level i exists on level i-1 too, and the two copies are linked by a `down` pointer. The sparse levels play the part of the express lanes of a skip list.

**The operations.**

- *Point location.* Start at the root of the sparsest level and go down to the smallest cell that contains the query. Follow `down` to the same cell one level lower and continue from there, until level 0. Expected O(log n) steps (the paper's theorem).
- *Insert.* Flip a fair coin until it fails to choose how many levels the point reaches, then insert it into each of those levels, from the sparsest down, linking each new cell to its copy one level lower.
- *Erase.* Remove the point from the sparsest level first, so that no `down` pointer ever refers to a node that was freed.
- *Range query (ours).* The skip levels are used once, to find the smallest stored cell that contains the query box or ball. Below it the search walks level 0 only. A cell that lies wholly inside the query is reported as one block in tower32 (section 3.3). The paper's search with critical squares is implemented too and measured, but it is not the one used in the comparisons.
- *Nearest neighbour (ours, simplified).* The skip levels locate the query and give a first candidate. A best-first search over level 0 then stops when no cell can beat the candidate by a factor of 1 + eps.

**What a layout is.** The algorithm decides which nodes a query reads and in what order. The layout decides where those nodes sit in memory. Reading a node costs a cache miss when its cache line is not in the cache, so a layout changes what a query costs but not which nodes it reads. Four choices make up a layout in this project:

1. *How a node is stored.* The baseline has one 64-byte node type for cells and points alike (corner, level, parent, `down`, four 8-byte child pointers). `compact` keeps 64-byte internal nodes but uses 32-bit references with one bit that says "the target is a leaf", so a leaf can be a point with its two links, 16 bytes, in a pool of its own. `compact32` also drops the `parent` and `level` fields: an internal node fits in 32 bytes and a leaf is the 8-byte point alone. Two internal nodes then share one 64-byte cache line.
2. *Where nodes sit.* In allocation order (a node is placed where it was created), or in *tower order*: all the copies of one cell, one per level, stored next to each other. A search takes about two nodes per level, the copy of the cell one level lower and then one child, and in allocation order those two are usually far apart.
3. *Extra arrays.* tower32 also keeps the points sorted in Morton order, which is what answers a whole cell as one run (section 3.3).
4. *What an erase does.* tombstone32 marks the leaf dead with one bit in its parent's child slot and leaves the tree as it is, instead of unlinking it.

A search is a chain of dependent loads: it cannot know the next node before the current one has arrived. In the baseline a locate reads about 36 nodes at 100,000 points, each in its own cache line, so it can miss up to 36 times. The algorithm cannot be made to read fewer nodes without changing it; a layout can make several of them share a line or sit in a line that is already loaded. That is the whole idea of the project, and the variants in 3.2 are the ways we tried it.

### 3.2 The tree and its variants

| Variant | Internal node / leaf (2D) | What changes from the row above | Idea it tests | Outcome (simulated L1 misses per locate, 100,000 uniform points, section 6.1) |
| --- | --- | --- | --- | --- |
| baseline | 64 B / 64 B (one node type; 104 B in 3D) | the paper's structure, with 64-bit pointers | none: the reference | 20.75 |
| compact | 64 B / 16 B | 32-bit references; a tag bit in each says "leaf", so a leaf is a point and two links in a pool of its own | smaller leaves, and knowing a leaf without loading it | 14.33, the largest single step |
| compact32 | 32 B / 8 B (64 B / 12 B in 3D) | `parent` and the stored `level` dropped; two internal nodes per cache line | smaller nodes | 11.49 |
| tower32 | as compact32 | `relayout()` or `bulk_build` stores each cell's copies on all levels next to each other; also the Morton-order arrays of the whole-cell shortcut (3.3) | tower order | 9.10; the tree of every comparison |
| tombstone32 | as tower32 | an erase sets one bit in the parent's slot instead of unlinking; a rebuild when half the leaves are dead | a cheaper erase | erase 30 to 35 percent cheaper; later queries pay (6.6) |

**Layouts that were estimated, not built.** The what-if tool (`sqt_bench --mode layout`) rewrites the recorded trace of the baseline to the addresses another order would give, with chosen node and leaf sizes, and replays it through the cache model. Its orders are `built` (allocation order; it reproduces the baseline), `bfs`, `dfs` and `veb` (one skip level after another, each level in breadth-first, depth-first or van Emde Boas order) and `tower-dfs` and `tower-veb` (level 0 in depth-first or van Emde Boas order, each cell followed by its copies). These are not trees: the access pattern stays the baseline's. The tool is how the tower order was chosen before tower32 was written, and how the van Emde Boas idea was tested and dropped (section 4).

All variants pass the same randomized tests: a brute-force comparison of every operation and the invariants, in 2D and 3D, under ASan and UBSan.

### 3.3 The whole-cell shortcut

A range query that finds a stored cell wholly inside the box does not need to walk it. tower32 keeps the points in Morton order in two sorted arrays and answers the cell with one run. This is why large range queries are fast, and it is a trick, not a layout effect: the chart below shows it. The same arrays are the overlay that keeps queries valid through up to n/64 updates.

&#91;embedded content: Median ns per box query, seeds 1 and 2, leaf 20; findings 'Separating the whole-cell shortcut from the layout'\]

With the shortcut off the quadtree is level with the kd-tree at 1,000,000 points and 1.4 to 1.6 times slower at 100,000. The win is the shortcut, not the layout: a kd-tree whose subtrees kept their points in a sorted array could do the same.

**Morton order** (also called Z-order) gives each point one number by interleaving the bits of its x and y. Sorting by that number visits the grid in a recursive Z, so points that are close in space stay close in the list, and every quadtree cell is one unbroken run of it.

&#91;embedded content: Morton order on a 4 x 4 grid\]

In the grid, the highlighted quadrant holds cells 4 to 7, which sit next to each other in the sorted array.

**A lesson worth a paragraph.** The shortcut's first rule fired for a cell only if the cell would hold at least 8 points under an even spread over the whole 2^32 domain. Real data is not spread that way: a city fills about 0.2 percent of the domain, so a cell inside it is small compared with the domain and its even-spread estimate stays far below 8 even when it holds thousands of real points. The test failed for every cell, the shortcut never ran, and each window was answered by walking level 0, as the kd-tree does, so the NYC taxi windows tied the kd-tree where GeoNames won by 3 times. After checking that the data was valid we changed the rule to "the occupied cells of that level hold at least 8 points on average". Taxi windows of 10,000 results went from 0.96 to 0.28 of the kd-tree's time, uniform did not change (there the even-spread guess is right), and no answer changed (0 mismatches in 23 files). The real data set exposed a bug that generated data could not.

**How the shortcut was found.** Seven questions, in the order we asked them (`docs/shortcut.md` has the full story):

| # | Question | Answer |
| --- | --- | --- |
| 1 | Why are large boxes 2 to 3 times slower than the kd-tree? | Not the work (about 37 instructions per result in both) but the branches: 1.44 mispredictions per result against 0.23, in the walk over subtrees wholly inside the box. |
| 2 | Can the walk be made branch-free? | Yes: mispredictions fell from 1.44 to 0.03 per result and counting from 17.5 to 10.0 ns per result. The gap to the kd-tree shrank by a third and did not close: a chain of dependent loads remained, and prefetching the children did not help. |
| 3 | Can the subtree be skipped altogether? | Yes, with one run of the Morton order and two binary searches. Clustered box of side 0.1: 0.25 of the kd-tree's time, down from 2.18. |
| 4 | Do updates ruin it? | The first version dropped the sorted arrays at the first update. An overlay (erased indices, inserted points) keeps them valid for up to n/64 updates. |
| 5 | Is the win the layout or the shortcut? | The shortcut: with it off the quadtree is level with the kd-tree on large boxes at 1,000,000 points. |
| 6 | Why did the win vanish on the NYC taxi data? | The threshold rule assumed an even spread over the whole 2^32 domain. A city fills 0.2 percent of it, so the shortcut never fired (0 percent of a window's points). |
| 7 | Does the fix hold? | The rule now counts occupied cells: taxi windows went from 0.96 to 0.28 of the kd-tree's time, uniform did not change, and 23 files show 0 mismatches. |

**The investigation tricks, worth reusing.**

- A switch, not a rewrite: `--shortcut off` builds no arrays, so every claim of the form "X is due to the shortcut" is one run with the switch on and one off, on the same data and seed.
- Hardware counters (`perf_event_open`) around the queries split time into work (instructions per result), stalls (cycles per result) and mispredictions. This showed the problem was branches, not work.
- Ruling explanations out one by one, each with a small program: node order in memory, a small-tree control (the same walk on 3,000 points ran at 2 ns per leaf because the predictor memorised the pattern), prefetching, and an iterative walk without removing the branches.
- Changing one property of the data at a time (`scripts/taxi_controls.py`): the taxi set stretched to fill the grid, moved off its lattice, and both. The lattice was irrelevant, the size mattered.
- Replaying the query outside the tree (`scripts/window_decomposition.py`): cut each window into whole cells and count the points in cells of at least 8. The most any rule could answer from the arrays was 92 to 94 percent on all three sets; the old rule answered 75 (GeoNames), 35 (stretched taxi) and 0 (taxi).
- Controls on both sides of a change: six runs of the old rule from the old binary, then the new rule, with every answer compared against the kd-tree's.
- Checking the data before blaming the tree, and keeping a first fix that measured null as evidence (measuring the rule against the smallest cell that holds all points changed nothing).
- A test that can fail: removing the subtraction of erased indices makes the overlay tests fail, and a dense-corner test pins the new rule.

**Costs and limits.** 16 more bytes per point (72 against 56) and a one-pass build (22 ms at 100,000 points). Only untraced 2D trees use it, so the simulated and 3D results never include it. The arrays are dropped after n/64 updates until `rebuild()`. The threshold 8 was not tuned.

### 3.4 Tools

An access tracer (`NullTracer` and `RecordingTracer`), a cache simulator, `perf_event_open` counters, `sqt_bench` (the experiments), `sqt_server` and a React site. The tree is generic in the dimension; 3D is wired for the simulated modes, the sweeps, the kd comparison and a small 3D view.

## 4. Analysis: running time and cache cost

What is proved, what is argued and what is only measured differ, so each claim below says which it is. In short: the expected O(log n) time of point location, insertion and deletion is the paper's theorem, and our variants keep it because they run the same algorithm; the shortcut has a bound of its own for the cells it answers; for cache misses we prove a bound for the tower layout (the end of this section) and otherwise have a measured model.

**Running time (RAM model).**

- **Proved in the paper, not by us:** point location, insertion and deletion take expected O(log n) time, and an eps-approximate range query O(log n + eps^(1-d)) plus the output (Eppstein, Goodrich and Sun 2008, Section 5). The idea for location has two parts. First, the number of levels is O(log n): a point reaches level l with probability 2^(-l), so the probability of more than l levels is at most n \* 2^(-l), and the expected number of levels is at most log2 n + 2. Second, the search visits an expected O(1) nodes on each level (the paper's argument, not repeated here).
- **Checked against the measurements:** the bound gives 18.6 and 21.9 levels at 100,000 and 1,000,000 points, and our trees have 19 and 22. A locate visits 36.4 distinct nodes at 100,000 points and 44.0 at 1,000,000, which is 1.21 times more; log2 n grows 1.20 times. Two sizes are consistent with Theta(log n) but do not prove it.
- **The variants keep the bound.** `compact`, `compact32`, `tower32` and `tombstone32` change how a node is stored and where it sits in memory, not which cells a search visits, so the cells visited are the baseline's and the bound carries over. Only the cost of one visit changes. (The distinct nodes per locate fall from 36.4 to 27.8 in the table below, most likely because a leaf is no longer a node of its own; we did not isolate this.)
- **The shortcut has a bound for the part it handles.** A cell wholly inside the query box is answered with two binary searches over the n sorted keys: O(log n) to count, and O(log n + k) to list k points. This is a proof for that step only.
- **The tombstone erase** costs a locate plus one bit, which is why its saving is bounded by the locate cost (findings, "Updates: which half is slow"); measured, it is 30 to 35 percent cheaper than tower32's erase.
- **Not proved:** a worst-case or expected bound for our range query (it uses the skip levels once, then walks level 0, so it has none of the paper's eps^(1-d) bound), for our simplified nearest neighbour, and for the cost of the overlay that keeps the sorted arrays valid through updates (measured at about 0.5 microseconds per update while it holds entries). A rebuild with `relayout()` or `bulk_build` is amortised over the updates between rebuilds; the findings give the cost, "O(log n) in the number of steps, but the constant depends on the cache".

**Cache cost (ideal-cache model, 64-byte blocks).**

A search costs at most one miss per node it visits, so the expected number of misses is O(log n) for every variant. That is the bound for every variant; a sharper one for tower32 is proved at the end of this section. The question is the constant, and whether the cost could instead be O(log\_B n), as it is in a B-tree. Simulated numbers for one locate, 100,000 uniform points, the PC's machine model (L1 32 KiB; the laptop's 48 KiB L1 gives the 20.75 of section 6.1):

|  | nodes visited | blocks touched | L1 misses | last-level misses |
| --- | --- | --- | --- | --- |
| baseline | 36.4 | 36.4 | 22.1 | 4.0 |
| tower32 | 27.8 | 18.5 | 9.8 | 1.7 |

In the baseline every visited node is in its own block, so every visit can miss. In tower32 the same search touches half as many blocks.

&#91;embedded content: sqt\_bench --mode breakdown --n 100000 --alloc arena, variants baseline and tower32, 16,000 counted locates; findings 'Baseline: where the misses of one point location come from'\]

**A model that fits.** A tree has about 3.25 nodes per point over all its levels, so level i holds about 1.6 n / 2^i nodes, and with b-byte nodes it needs 1.6 n b / 2^i bytes. A level that is larger than the cache M keeps missing; a smaller one stays in the cache. The turning level is log2(1.6 n b / M), which is 8.3 for n = 100,000, b = 64 and M = 32 KiB. The measured curve is flat at about 2.1 misses per level up to level 5 and falls away after level 8, as the model says. The model also says each doubling of n adds one level that keeps missing, so about 2 more misses: from 100,000 to 1,000,000 points it predicts 7 more misses and the laptop's simulation shows 8.5 (20.75 to 29.21).

A likely reading of the 2 misses per level in the baseline, which we did not test directly, is the node that the `down` link leads to and the further node on the same level that the search visits (36.4 nodes over 19 levels is 1.9 per level). The tower order puts the copies of a cell next to each other, so the node reached through `down` is in the block the search already holds: tower32 touches 18.5 blocks over 19 levels, about one per level, and the curve drops to about 1 miss per level. The compact leaf matters as much: leaves caused 6.5 of the baseline's 22.1 L1 misses (29 percent), and in tower32 a leaf is 8 bytes and is rarely read at all (0.54 accesses per locate against 9.7), so it causes 0.5.

**What this does and does not establish.**

- Layout changes the constant, not the growth. Misses still grow with the number of levels that do not fit in the cache, about one more per doubling of n. A bound like O(log\_B n) would need the nodes of several levels along a path to share a block. Our layout does not try that, and we know of no result for skip quadtrees. For static balanced binary trees van Emde Boas layouts reach O(log\_B n) (Prokop 1999; Bender, Demaine and Farach-Colton 2000). Whether a layout across levels can do the same here is the natural next question.
- The model is read off one distribution, one size and the simulator. It is an explanation that fits, not a derivation. The simulator is a set-associative model of the machine; real counters report 1.3 to 2.4 times its misses (section 6.2, unexplained).
- The shortcut is not in these numbers, because a traced tree never uses it. It has a cache argument of its own: the points under a whole cell are one contiguous run, so reading k points costs about k \* 8 / 64 blocks, and a walk costs at least one miss per cold node. Measured on 1,000,000 uniform points, a box of side 0.1 (about 10,000 results) takes 5,951 L1 misses on the quadtree, 17,279 on nanoflann and 24,274 on PCL (section 6.5).

**Cache-oblivious or cache-aware?** In the ideal-cache model an algorithm is *cache-oblivious* if it never uses the block size B or the cache size M, and *cache-aware* if it does (a B-tree whose nodes are B bytes is the standard example; Frigo, Leiserson, Prokop and Ramachandran 1999). Ours is cache-oblivious in form, with one constant tuned to the usual 64-byte line, and it does not reach the optimal bound.

- *The algorithms never use B or M.* Locate, insert, erase, range and nearest neighbour are the paper's, and the layouts only change where nodes sit.
- *Tower order depends on the tree alone.* The copies of a cell are stored next to each other whatever the block size. The what-if runs show that the gain holds across block sizes (a trace of the baseline rewritten in another order, 100,000 uniform points, 16-byte leaves and 32-byte nodes, M = 1 MiB): ideal-cache misses of a locate at B = 64, 256, 1,024 and 4,096 bytes fall from 6.68, 6.56, 7.83 and 9.59 in allocation order to 4.79, 3.62, 3.21 and 2.98 in tower order.
- *The node size is the one choice that looks at the line.* An internal node is 32 bytes, so two fill a 64-byte line and none straddles two. It is a power of two that divides the line of the mainstream processors, as an allocator would choose, and it is a constant of the layout, not a parameter of the algorithm. On a machine whose line 32 does not divide, the tree would still be correct and would only lose the sharing.

**Oblivious, but not optimal.** The number of misses of a locate is still O(log n): it grows by about one per doubling of n (above), where a cache-oblivious B-tree reaches O(log\_B n). So the accurate description is "cache-oblivious in form, tuned to 64-byte lines, without the optimal bound". Whether a van Emde Boas order could close the gap was tried with the what-if tool and is answered by the proofs that follow: for this structure it cannot, at the block sizes we measure. A different structure, the points in Morton order in a cache-oblivious B-tree, would give O(log\_B n) point location, but it would no longer be a skip quadtree.

**A proof for tower32, and why a van Emde Boas order does not help.** The cache cost above was measured. This part proves what the tower layout achieves, and why the van Emde Boas order tried in the what-if runs cannot do better than a constant factor. The full text is `docs/cache-analysis.md`; the numbers are in findings, "Van Emde Boas order: what-if at three sizes".

**Model.** The cost of a search is the number of distinct blocks of B bytes it touches, from a cold cache (a warm cache can only lower it). An internal node has s = 32 bytes. The tower of a level-0 node is that node and its copies on the higher levels; it has at most s(L+1) bytes, about 700 at a million points. The tower32 layout is a depth-first order of level 0 with each tower directly after its node. P is the path of level 0 from the root to the cell of the query, and W(v) is the number of bytes of all the towers in the subtree of v.

**Four facts.**

- **F1, nesting.** Every cell of level i is a cell of level i-1: a cell is a node when at least two of its quadrants hold points, and the points of level i are points of level i-1.
- **F2, one path.** Every node that a point location visits has a cell that contains the query, so by F1 it lies in the tower of a cell of P.
- **F3, contiguity.** In tower order, the subtree of v and all copies of its cells are one interval of W(v) bytes, because a depth-first order lists a subtree in one run and the copies stand inside the run of their node.
- **F4, size.** W(v) is at least s(m-1)/3 for m points under v (a node has at most 4 children). Its expectation over the random heights is at most 2sm.

**Theorem 1 (tower32, upper bound; proved).** Call a cell of P heavy when W is more than B, and let h be the number of heavy cells. Then

```latex
D_B(q) \le 3 + h\,\Bigl(2 + \frac{s(L+1)}{B}\Bigr), \qquad D_B(q) \le N(q),
```

where N(q) is the number of nodes the search visits. *Proof.* W does not increase along P, so the heavy cells are a prefix of P. A visited node whose cell is a heavy cell v lies in the tower of v, an interval of at most s(L+1) bytes, so in at most 2 + s(L+1)/B blocks. Every other visited node belongs to the subtree of the first light cell, one interval of at most B bytes (F3), so to at most 2 blocks. The leaf read at the end is one more block. The second bound is the trivial one.

When B is at least s(L+1), about 700 bytes, the factor is at most 3. Below that a tower is longer than a block and N(q) is the better bound; that is why at B = 64 a locate touches 18.5 blocks for 27.8 nodes (table above) and not fewer.

**Corollary 2 (any point set; proved).** The path P depends on the points only, and the heights are independent of it. By F4 and Markov's inequality, Pr\[W(v) > B\] is at most min(1, 2sm(v)/B). If the subtree at depth j holds at most c n / 4^j points (a uniform set, up to the constant c), the expected number of heavy cells is at most log\_4(2csn/B) + 4/3, so for B above the tower size

```latex
E[D_B] = O\bigl(\log_4 (n s / B)\bigr).
```

The cost falls by about one level, one or two blocks, each time B is multiplied by 4. That is log(n/B), not log n / log B. The layout is cache-oblivious, since it never reads B, but it is not O(log\_B n).

**Proposition 3 (the bound is tight for this layout; proved).** Take a complete quadtree (n = 4^k points on a grid, the query uniform among them). In depth-first order, the child in slot c of at least 1 starts at least W(child 0), which is at least s(m-1)/3 bytes, after its parent. When that is more than B the two cells are in different blocks, and since addresses along P increase each such step adds a block. A step goes to a slot of at least 1 with probability 3/4, so E\[D\_B\] is at least 1 + (3/4) times the number of depths j with m(v\_{j+1}) more than 3B/s + 1, which is Omega(log\_4(ns/B)).

**Theorem 4 (layouts that keep the levels apart; proved).** Call a layout level-separated when no block holds nodes of two levels, except at most one block at each boundary between two levels. The `bfs`, `dfs` and `veb` orders of the what-if tool are level-separated, because they lay out one level after the other. For every B, every order inside the levels and every query, a point location with top level L\_q has

```latex
D_B(q) \ge (L_q + 1)/2 .
```

*Proof.* The search goes from the top level to level 0 through `down` links, so it visits at least one node on each of the L\_q + 1 levels. A block serves one level, or two at a boundary.

Since E\[L\] is at least log2 n - 1, this is Omega(log n) whatever B is: **no order inside a level, van Emde Boas included, can give O(log\_B n) when the levels are kept apart.** The log n of a skip quadtree comes from its levels, and a van Emde Boas order shortens the walk inside one tree, of which a search makes only about 2 steps per level. The tower order escapes the bound because it is not level-separated. This is a cold-cache statement; with a cache the top levels stay in it, and the levels below keep paying ("A model that fits" above), which is an argument and not a proof.

**Proposition 5 (a van Emde Boas order over the towers; proved).** Lay out level 0 by the recursive height split of the what-if tool, each tower in line (`tower-veb`). Let g = floor(log\_4(3B / (s(L+1)))) and suppose g is at least 1. For a path of depth d,

```latex
D_B(q) \le 4(d+1)/g + 4 .
```

*Proof.* A piece of height h holds at most (4^h - 1)/3 cells of at most s(L+1) bytes, so at most B bytes when h is at most g, and a piece is contiguous. Take the finest level of the recursion whose pieces have height at most g. The pieces above them were taller than g and the split gives each part at least half, so these have height at least g/2. A path leaves a piece only after crossing its full height, so it meets at most 2(d+1)/g + 2 pieces, each in at most 2 blocks.

The bound holds for any tree shape, but it is in the depth d and beats the trivial d + 1 only when g is more than 4, that is for B above 1024 s(L+1)/3, about 240 KB at a million points. The reason is the tower: the cells near the root have Theta(log n) copies, so the unit that a block must hold several of is about 700 bytes, not 32. A weighted split would lower the threshold; we did not work it out. For blocks of 64 bytes to 4 KiB the provable gain is nil.

**What the runs show.** Ideal-cache misses of one locate, the baseline's trace rewritten in each order (uniform points, 16-byte leaves, 32-byte nodes, M = 1 MiB; `sqt_bench --mode layout`, three sizes). Each cell is the first order over the second.

| points | orders | B = 256 | B = 1,024 | B = 4,096 |
| --- | --- | --- | --- | --- |
| 100,000 | dfs / veb | 5.73 / 5.52 | 4.66 / 4.76 | 4.21 / 4.56 |
| 100,000 | tower-dfs / tower-veb | 3.62 / 3.63 | 3.21 / 3.08 | 2.98 / 2.63 |
| 1,000,000 | dfs / veb | 11.81 / 12.06 | 9.45 / 10.08 | 8.43 / 9.27 |
| 1,000,000 | tower-dfs / tower-veb | 7.55 / 8.02 | 6.35 / 6.04 | 5.91 / 5.03 |
| 4,000,000 | tower-dfs / tower-veb | 9.82 / 10.45 | 8.19 / 8.41 | 7.60 / 6.32 |

- **Inside a level, van Emde Boas order is no better than depth-first order.** It is within 10 percent either way at M = 1 MiB and worse by 3 to 34 percent at M = 32 KiB (12.41 against 16.60 at B = 4,096, 100,000 points). Theorem 4 says why: both leave the hops between levels as they were.
- **Over the towers it helps only at B = 4,096**, by 12, 15 and 17 percent at 100,000, 1,000,000 and 4,000,000 points, and is level or slightly worse at 256 and 1,024. The gain grows slowly with n, as a log n against log n / log B difference would, but stays far below what an ideal van Emde Boas order gives. Proposition 5 gives the reason in the worst case: a tower is about as large as a block of a few KB. A second reason, that the ideal cache already holds the heavy top of the tree (about 2ns/B cells, which fit in M up to roughly a million points at B = 4 KiB), is an argument we did not isolate.
- **Not tested:** a real tree in van Emde Boas order (the runs rewrite the baseline's trace, so they show what a layout could gain), other distributions, hardware counters, sizes above 4,000,000.

**What this answers.** The cost of a locate in tower32 is at most the O(log n) nodes it visits, and for B above about 700 bytes it is O(log\_4(ns/B)) blocks, tight for this layout (Theorem 1, Corollary 2, Proposition 3). A van Emde Boas order cannot give O(log\_B n) inside the levels (Theorem 4), and over the towers it pays only for blocks far larger than the lines and pages we measure (Proposition 5). Reaching O(log\_B n) would need a layout that does not keep levels apart, treats a cell with its tower as one unit, has a shallow level 0 (the bound above is in its depth, which clustered data can make large) and is rebuilt after updates, since van Emde Boas order is static. That is a different structure, as "Oblivious, but not optimal" above says. The decision not to build the variant is in `docs/decisions.md`, 2026-11-30.

## 5. Method

- **Misses.** Simulated misses come from replaying the trace of 20,000 operations (the first fifth warm up) through the machine model. Measured misses come from the counters on the untraced tree: 200,000 operations, median of 5 repeats, pinned to one CPU, governor `performance`. They are different quantities.
- **Machines.** The laptop produced the early runs and the PC (`khang-tran-pc`) the later ones; sets from two machines are never mixed. The plan's step 0 check, reproducing one laptop result on the PC, was not done.
- **Data.** Generated: uniform, clustered, diagonal, nested, gaussian, exponential, grid, ring, zipf. Real: GeoNames (2,000,000 places, Web Mercator, CC BY 4.0) and NYC 2014 yellow-taxi pickups (2,000,000 distinct cells).
- **The kd-tree.** nanoflann (an upstream snapshot taken after release 2.0.1, not the tagged release; decisions 2026-11-24), single-threaded and static, leaf size 10 and 20, as shipped. After updates the comparison rebuilds the kd-tree from the live points where it needs a baseline.
- **PCL's octree.** PCL 1.14.1 `OctreePointCloudSearch` (PCL has an octree and no quadtree), with 2D points at z = 0 and coordinates quantised to 24 bits because PCL stores float32. The leaf voxel comes from a depth parameter (`--pcl-depth`). The headers are vendored in `backend/third_party/pcl`, so no system install is needed.
- **Application workloads.** Nearest stored point, eps-neighbourhood, map windows of about 100, 1,000 and 10,000 points, a 32 x 32 heat map, and moving points.
- **Noise.** Two or three seeds per configuration. The simulator is not bit-deterministic (about 4 percent between runs of one binary), so differences below 5 percent are read as nothing. The counters are multiplexed: each event counts about 83 percent of the time (cycles 65 percent) and is scaled up.

## 6. Results

### 6.1 The layout, simulated

Simulated L1 / last-level misses per locate, uniform points:

| n | baseline | compact | compact32 | tower32 |
| --- | --- | --- | --- | --- |
| 100,000 | 20.75 / 4.79 | 14.33 / 2.78 | 11.49 / 1.80 | 9.10 / 1.74 |
| 1,000,000 | 29.21 / 13.28 | 20.41 / 8.71 | 16.50 / 6.72 | 13.16 / 5.41 |

&#91;embedded content: Simulated misses, uniform points; findings 'Compact32 and tower32'\]

The 16-byte leaf is the largest single step. The tower order removes a further 20 percent of what compact32 misses.

tower32 saves 56 and 64 percent at 100,000 points and 55 and 59 percent at 1,000,000. The steps repeat on gaussian, exponential, grid, ring and zipf points: at 1,000,000 points tower32 removes about 53 percent of the L1 misses of a locate, 42 to 44 of a nearest neighbour, 35 to 40 of an erase and 46 to 61 of a range query. No distribution reverses anything. Placing a new cell in the free half of its copy's block at insert time did nothing (tried and removed); the gain needs a global order, hence `relayout()`.

### 6.2 The layout, on the hardware

tower32 against the baseline. L1 columns are percent fewer misses, simulated / measured; time is percent less.

| Set, n | Locate L1 | Locate time | nn time | Range time |
| --- | --- | --- | --- | --- |
| uniform, 100,000 | 56 / 45 | 21 | 12 | 21 |
| uniform, 1,000,000 | 55 / 49 | 41 | 26 | 38 |
| GeoNames, 1,000,000 | 53 / 46 | 38 | 30 | 54 |
| taxi, 1,000,000 | 53 / 47 | 38 | 28 | 63 |

&#91;embedded content: Locate, tower32 against baseline; findings 'Step 5, hardware'\]

The time saved grows with the set: 21 percent at 100,000 points against 38 to 41 at 1,000,000.

- The simulator predicts the L1 saving within 12 points for locate and erase.
- The hardware removes far more last-level misses than the simulator: 68 to 93 percent against 41 to 79 at 1,000,000 points. A prefetcher that likes the tower order is the suspect; it was not tested.
- Measured L1 misses are 1.3 to 2.0 times the simulated ones at 100,000 points and 1.7 to 2.4 at 1,000,000. The gap grows with n, so it is not a fixed cost.
- At 100,000 points tower32's erase saves 29 to 36 percent of L1 misses and about 90 percent of last-level misses, yet only 5, 2 and -3 percent of time (22 to 25 percent at 1,000,000). Unexplained.
- Counters were first readable on the night of 2026-11-22, after `perf_event_paranoid` was lowered. Earlier PC runs are simulated and timed only.

### 6.3 Against a kd-tree

Ratio of the quadtree's time to nanoflann's (below 1: the quadtree is faster), GeoNames, 1,000,000 points:

| Query | Ratio |
| --- | --- |
| nearest stored point | 2.6 |
| eps-neighbourhood, about 100 points | 1.4 |
| map window, about 100 points | 1.0 |
| map window, about 1,000 points | 0.87 |
| map window, about 10,000 points | 0.25 (0.33 before the rule change) |
| heat map 32 x 32 | 1.3 |

At 100,000 points the quadtree is further behind on every row except the 10,000-result window. On clustered points at 1,000,000, a box of side 0.1 takes 0.04 of the kd-tree's time, side 0.01 takes 0.43 and a thin box (aspect 100) 0.31; on uniform points the same boxes take 0.35, 1.19 and 0.92. The win grows with how clustered the set is (ring and zipf most; the grid behaves like uniform).

&#91;embedded content: Mean of 2 seeds, leaf 20, from the pcl kd runs; findings 'The skip quadtree against PCL's octree'\]

**Honest summary.** The kd-tree wins nearest neighbour and small queries. The quadtree wins large windows, and that win is the shortcut, which a kd-tree with a sorted array per subtree could copy. The memory cost is 56 bytes per point (72 with the whole-cell shortcut's arrays, section 3.3) against 21 for the kd-tree's index plus its points.

### 6.4 Why fewer cache misses did not make the quadtree faster

At 1,000,000 uniform points tower32 takes about 2 times fewer L1 misses than nanoflann on a locate and 4.5 times fewer last-level misses, yet it is no faster on locate (456 ns against 448) and 1.9 times slower on nearest neighbour. The misses are not the bottleneck; the instruction count is. The numbers come from `sqt_bench --mode profile --n 1000000 --dist uniform --kd-leaf 20 --pin 2 --seed 1` on the PC (i5-10500, Release build, `NullTracer`, queries at stored points, median of 5 passes of 20,000 queries), file `results/khang-tran-pc-2026-11-25T00-27-11.json` (findings: "Why fewer misses did not make the quadtree faster"). The same command run three times gave quadtree locate times within 4 percent of each other and nearest-neighbour times within 3 percent. The kernel multiplexes the hardware counters, so cycles and instructions per cycle are approximate: the cycle counts imply clock rates above the CPU's 4.5 GHz maximum, so they are somewhat overcounted. Time in nanoseconds is the reliable figure.

**Per query, 1,000,000 uniform points.**

| Query | Tree | Time (ns) | Instructions | Cycles | Instructions per cycle | Branch misses | L1d misses | dTLB misses | Last-level misses |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| locate | tower32 | 456 | 2,588 | 2,292 | 1.13 | 10.8 | 29.0 | 3.4 | 2.0 |
| locate | nanoflann | 448 | 1,799 | 2,094 | 0.86 | 14.2 | 62.3 | 13.5 | 9.4 |
| nearest neighbour | tower32 | 857 | 4,502 | 3,786 | 1.19 | 27.5 | 49.4 | 5.5 | 3.9 |
| nearest neighbour | nanoflann | 451 | 1,813 | 2,045 | 0.89 | 13.6 | 63.4 | 15.3 | 9.6 |

The kd-tree's "locate" is a nearest-neighbour search that must return distance 0, because nanoflann has no exact lookup. Ours is a plain membership test, so the locate row favours the quadtree a little and the nearest-neighbour row is the fair one.

**The cache argument, step by step.**

1. Time per query is cycles over clock rate, and cycles = instructions / (instructions per cycle). Cache misses act only through the second factor: a tree that stalls on memory runs at a lower instructions-per-cycle.
2. So the cycle ratio quadtree : kd-tree = (instruction ratio) x (kd-tree's IPC / quadtree's IPC). The second factor is what the cache advantage buys. Measured: 0.86 / 1.13 = 0.76 on locate and 0.89 / 1.19 = 0.75 on nearest neighbour, so the quadtree runs about 1.3 times more instructions per cycle.
3. The first factor is what we pay: 2,588 / 1,799 = 1.44 on locate and 4,502 / 1,813 = 2.48 on nearest neighbour.
4. Locate: 1.44 x 0.76 = 1.09, which matches the measured cycle ratio 2,292 / 2,094 = 1.09 (the wall-clock ratio is 1.02, a tie within the noise of the overcounted cycles). Nearest neighbour: 2.48 x 0.75 = 1.86, matching 3,786 / 2,045 = 1.85 (wall clock 1.90).
5. Conclusion: with the layout as it is, the quadtree wins on time only if it executes fewer than about 1.3 times the kd-tree's instructions. Locate sits just outside that (1.44); nearest neighbour is far outside it. Steps 1 to 4 are arithmetic on measured counters, not a bound: they show where the time goes, and they do not prove that no layout could win.

The miss counts themselves follow the model of section 4 (a level of the tree keeps missing until it fits in the cache). Our locate touches about one block per node on the path, and the tower layout puts the copies of one cell next to each other; nanoflann's leaf buckets are read through an index array and then a separate point array, which is a likely source of its extra misses and its dTLB misses. This explanation is read from the structure, not tested separately.

**Where our instructions go.** Three scratch variants of the search, run on the same data in an earlier scratch run of the same measurement, before the profile mode existed (its as-built locate took 394 ns where the profile mode takes 456, so compare rows within this table, not across the two). Each variant returned exactly the answers of the real tree on 40,000 locates and 20,000 nearest-neighbour queries. None of them is in the repository.

| Variant (uniform, 1,000,000 points) | Time (ns) | Instructions | Branch misses |
| --- | --- | --- | --- |
| locate as built (walks all 22 skip levels) | 394 | 2,228 | 10.2 |
| locate on level 0 only, from its root | 158 | 639 | 0.6 |
| nanoflann locate | 458 | 1,886 | 15.7 |
| nearest neighbour as built | 829 | 4,370 | 25.1 |
| nearest neighbour without the skip-level walk | 1,307 | 8,308 | 44.6 |
| nearest neighbour, depth first, fixed array as the stack | 688 | 3,813 | 15.7 |
| nanoflann nearest neighbour | 451 | 1,714 | 13.9 |

- **The skip levels are most of a locate's cost on this data.** Level 0 alone is a compressed quadtree whose mean leaf depth is 10.7 (13.2 on the clustered set, maximum 14 and 17). It needs 3.5 times fewer instructions and almost no branch misses (0.6 against 10.2), and it is 2.5 times faster, also faster than nanoflann. On the clustered set it was 187 ns against 471 (as built) and 489 (nanoflann). It is not our structure: it is a compressed quadtree, so it shows what the skip levels cost, not a result for the skip quadtree. Coordinates are integers on a 2^32 grid, so the depth of a compressed quadtree is at most 32 whatever the data; the skip levels exist to bound the depth when it can grow with n. Whether they pay on adversarial data, such as points at geometrically shrinking spacing, is not tested.
- **The nearest-neighbour search is the larger gap.** About 59 percent of its instructions are the skip-level walk (estimated from the locate's own 2,556 of 4,345), which only supplies a first candidate; dropping it makes the search much slower (1,307 ns), because that candidate prunes the search. Replacing the priority queue with a depth-first search that visits the nearest child first takes 688 ns instead of 829 (random queries: 893 against 1,368), still 1.5 times slower than nanoflann and with 2.2 times its instructions.
- **Read from the code, not measured.** A locate passes the same point as both ends of the query, so each step computes the quadrant and the cell test twice. Every node reference goes through a chunked pool (a chunk table, then the node), two dependent loads that nanoflann's pointers avoid. The parent holds only references, so a child is loaded before its cell can be tested; the findings ("Head reads of nodes the search does not enter") measured that at up to a third of the L1 misses. The nearest-neighbour search allocates a heap per query and takes the first non-empty child as its starting candidate, not the nearest one.

**The same comparison on the laptop and on the PC.** The 2026-11-11 run on the laptop (i3-1005G1, 4 MiB last-level cache) had the quadtree ahead of nanoflann on locate (time ratio 0.73) and on small boxes (0.99); on the PC (i5-10500, 12 MiB) the same code gives 1.00 and 1.19. To separate machine from code, the tree of that day (commit `c071736`) was built and run on the PC beside today's: the two PC columns agree within noise, so the code did not change the result, the machine did.

| Uniform, 1,000,000 points: time of the quadtree / time of nanoflann | Laptop, 2026-11-11 | PC, binary of 2026-11-11 | PC, current binary |
| --- | --- | --- | --- |
| locate | 0.73 | 1.00 | 1.02 |
| nearest neighbour | 1.63 | 1.93 | 1.85 |
| box of side 0.01 | 0.99 | 1.19 | 1.18 |
| box of side 0.1 | 0.27 | 0.34 | 0.34 |
| ball of radius 0.1 | 0.45 | 0.54 | 0.54 |

A ratio above 1 means the kd-tree is faster. On the PC the kd-tree gained more than the quadtree. The likely reason is the larger last-level cache: the kd-tree is the one that misses it, so a bigger cache helps it more. That fits the pattern, because the rows that depend on cache shrank while the whole-cell shortcut rows did not (clustered box 0.1: 0.06 on the PC, 0.06 on the laptop). It is not tested: the machines also differ in core, clock and memory, and a run at a size that exceeds the PC's 12 MiB (for example 4,000,000 points) would show whether the gap closes. It also fits step 2 above: a larger cache raises the kd-tree's instructions-per-cycle toward ours, so the instruction gap shows through.

**What this section does not show.** One machine for the counters (multiplexed, cycles overcounted), one distribution for the instruction breakdown (uniform; the clustered set was run for locate and nearest neighbour and points the same way), D = 2 only, and no run with the skip levels removed from the real tree. The scratch variants are not part of the tested code, and the explanation of the instruction gap in the code-reading bullet is a hypothesis.

### 6.5 Against PCL's octree

PCL's octree is slower than the skip quadtree on every query at 1,000,000 points and faster at updates and builds. No depth setting makes it competitive on clustered points. (Findings, "The skip quadtree against PCL's octree"; decision 2026-11-24.)

**Setup.** PCL has an octree (`OctreePointCloudSearch`, version 1.14.1) and no quadtree, so the 2D points go in with z = 0 and use 4 of the 8 child slots. PCL stores float32, so we quantise coordinates to their top 24 bits, which is exact in a float. Its one tree parameter is the depth: a leaf voxel is 2^(24 − depth) wide. The automatic depth assumes an even spread, round(log4(n / 20)), which is 6 at 100,000 points and 8 at 1,000,000. PCL cannot remove one point, so our wrapper takes the point's index out of its leaf and drops the voxel when the leaf is empty; an insert is `addPointToCloud`. The headers are vendored in `backend/third_party/pcl`. `scripts/run_pcl.sh` ran 7 distributions at 100,000 and 1,000,000 points, queries at stored points and at random points, 2 seeds, under a 4 GB memory cap; `scripts/pcl_table.py` prints every table.

&#91;embedded content: Mean of 2 seeds, PCL depth 8 (automatic), queries at stored points; findings 'The skip quadtree against PCL's octree'\]

On uniform points the gap is 1.2 times on small boxes and balls and 3.5 to 4.8 times on locate and on large square boxes and balls. PCL's `boxSearch` only tests whether a voxel overlaps the box. It has no "wholly inside" step and copies each leaf's index list, so the whole-cell shortcut that separates the quadtree from nanoflann separates it from PCL too. On clustered points the automatic depth is wrong: leaves hold thousands of points and a locate takes 38 microseconds (82 times the quadtree's), 55 on ring and 61 on zipf.

&#91;embedded content: Seed 1, queries at stored points; scripts/run\_pcl.sh part 3, scripts/pcl\_table.py\]

A deeper tree repairs locate (2.0 microseconds at depth 12, still 4.3 times the quadtree's 0.47) but a box of side 0.1 grows from 1.3 to 16.7 milliseconds, against the quadtree's 61 microseconds. Ring and zipf behave the same way. Uniform points show that depth is not the whole story either:

| depth | build, ms | bytes per point | locate, ns | box 0.01, ns | box 0.1, ns | ball 0.01, ns | erase + insert, ns |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 6 | 43 | 21 | 11,676 | 8,135 | 156,897 | 9,797 | 278 |
| 7 | 61 | 23 | 3,666 | 5,085 | 162,211 | 7,476 | 219 |
| 8 | 121 | 28 | 1,933 | 5,126 | 237,891 | 5,841 | 263 |
| 9 | 194 | 46 | 1,625 | 8,977 | 541,777 | 9,160 | 312 |
| 10 | 217 | 101 | 1,641 | 15,702 | 1,105,289 | 15,065 | 390 |

Uniform, 1,000,000 points, seed 1; the quadtree takes 446 ns to locate, 4,112 for box 0.01, 48,816 for box 0.1 and 4,597 for ball 0.01. At the best depth for each operation PCL takes 1.2 times the quadtree's time on box 0.01 and ball 0.01, 3.2 times on box 0.1 and 3.6 times on locate.

**Cache.** Hardware counters (untraced trees, 1,000,000 points, queries at stored points) show why: the quadtree has the fewest misses in every row.

| per operation | quadtree L1 / last level | nanoflann L1 / last level | PCL L1 / last level |
| --- | --- | --- | --- |
| locate, uniform | 32.7 / 2.3 | 58.0 / 9.0 | 108.4 / 17.1 |
| locate, clustered | 33.6 / 2.1 | 62.6 / 9.1 | 2,849.8 / 427.6 |
| box 0.01, uniform | 280.5 / 52.8 | 373.8 / 84.7 | 506.9 / 115.8 |
| box 0.1, uniform | 5,951 / 1,041 | 17,279 / 3,885 | 24,274 / 6,036 |
| box 0.1, clustered | 25,809 / 1,459 | 149,783 / 36,318 | 183,905 / 37,123 |

**Memory and build.** 22 to 28 bytes per point (the quadtree 56, nanoflann 14 for the index alone and about 30 with its point array); a build takes 121 ms on uniform points against 253 for the quadtree and 198 for nanoflann. Updates are where PCL wins: an erase-and-insert pair takes 258 ns against 799 on uniform points, and 0.30 to 0.78 of the quadtree's time on the other sets.

**Correctness and limits.** The quadtree matched nanoflann's counts in all 672 comparison rows. PCL's box and ball counts differ in a few sampled queries, because quantised coordinates and the voxel test let points up to 255 units beyond an edge in (the findings give the counts per distribution). Not tested: PCL's other octree classes and its FLANN kd-tree, 3D use, a nanoflann leaf-size sweep next to PCL, a depth sweep with more than one seed (depths were chosen by hand), and simulated misses for PCL.

### 6.6 Updates

The erase is the slow half: 483 ns against 74 for the kd-tree at 100,000 points (6.5 times) and 944 against 192 at 1,000,000 (5 times), because nanoflann only marks the point removed. Our insert is faster (359 against 608 ns, and 683 against 915).

&#91;embedded content: Uniform points, mean of 2 seeds, from the pcl kd runs; findings 'Updates: which half is slow' and 'The skip quadtree against PCL's octree'\]

Our insert beats nanoflann's. PCL beats both at insert, because it only appends to the cloud and to a leaf, and its erase only removes an index from a leaf.

**tower32 does not rebuild by itself.** It is laid out in tower order once, when it is built (inserts and one `relayout()`, or `bulk_build`). After that, inserts and erases change it in place, and it is laid out again only when the caller asks for `relayout()` or `rebuild()` (a `bulk_build` of its own points); only tombstone32 rebuilds automatically. Without a rebuild the order wears slowly: after n updates a locate has 15 percent more L1 misses at 100,000 points (9.14 to 10.55) and 16 percent more at 1,000,000 (13.18 to 15.34), still fewer than compact32's 12.38 and 17.90, and a second `relayout()` brings it back to the fresh figure (9.17 and 13.05). Updates also cost the whole-cell shortcut: after n/64 updates its arrays are dropped until `rebuild()`, so a box of side 0.1 takes 17,071 ns after n update pairs against 6,907 ns on a fresh tree (100,000 points). (Findings, "How fast the tower layout degrades under updates" and "The tombstone variant".)

**When a rebuild pays.** A `relayout()` takes 130 ms at 100,000 points and 2.3 s at 1,000,000, and it slows down as the tree outgrows the cache, because it chases pointers itself. `rebuild()` gives the same layout 5 to 8 times cheaper; its longest pause is 28 against 157 ms at 100,000 points and 0.31 against 2.5 s at 1,000,000. Whether to rebuild depends on how many searches follow each update. With no searches, never rebuilding is cheapest. From about one locate per update a rare rebuild (every 4n updates) pays, and the best period shortens as searches become more frequent: 2n at 10 locates per update and n/4 at 100, where the cost per update is 36 percent below never rebuilding (1,000,000 points, laptop). (Findings, "What `relayout()` costs", "How often to relayout" and "Rebuilding with `bulk_build` instead of `relayout()`".)

The tombstone variant makes the erase 30 to 35 percent cheaper (319 ns at 100,000 points), which is the bound the analysis gave. With no rebuild it ties the kd-tree on an erase-and-insert pair at 100,000 points (337 against 337 ns) and is within 16 percent at 1,000,000. The price: twice the nodes after n pairs, large boxes 1.5 to 1.6 times slower, and every rebuild policy tried (thresholds 0.5, 0.25, 0.1) costs about what plain tower32 costs or more.

### 6.7 3D

Simulated only. Uniform points, 1,000,000, locate L1 misses: baseline 40.0, compact 18.7, compact32 18.8, tower32 18.8. The compaction saves 53 to 55 percent and the tower order nothing; in 2D the three steps remove 30, 19 and 19 percent. A plausible reason, not tested: a 3D internal node is a full 64-byte line, so a tower has no neighbour in the same line. A smaller 3D node would test it.

### 6.8 Things that did not work

Four ideas were built and then dropped or set aside. Each paragraph says what was expected, what was measured and why it did not help, as far as we know.

**A branch-free boundary walk for small queries.** A callgrind profile put about 70 percent of the remaining mispredicted branches in the boundary walk of box and ball queries (`range_visit`, `ball_visit`), against 10 percent in reporting. A branch-free version for untraced 2D trees turned quadrants that miss the query into empty children by arithmetic and tested leaves without a branch. It cut the mispredictions of a box with about one result from 12.1 to 8.3 per query on uniform points and from 6.3 to 3.4 per result on clustered points, and the tests passed. The time did not move: a box of side 0.001 took 394 to 747 ns before and 379 to 423 ns after on uniform points, within the noise of the machine, and the 80-run kd comparison showed no change. The cost of a small query is the descent to it, a chain of dependent loads through the skip levels, not the branches of the walk. The change was reverted; the `kdfast *` result files keep the evidence. (Findings, "Small queries: a branch-free boundary walk did not help".)

**Placing a new cell next to its copy when it is created.** The idea was to keep a tower together without a rebuild: a new internal node goes into the free half of the cache line that holds its copy one level down. Simulated locate misses were 11.49 L1 per locate with and without it. Copies made by one insert are already adjacent, and a copy added by a later insert finds the neighbouring slot taken. Keeping towers together needs a global order, which is why tower32 lays out the whole tree at once (`relayout()`, later `bulk_build`). The change was removed. (Findings, "Compact32 and tower32".)

**The paper's critical-square range search.** We implemented the paper's eps-approximate range search, which finds the critical squares on every skip level, next to our simpler search (one descent through the skip levels, then a walk of level 0). Both return the same points. In simulation the paper's search has more L1 misses than the simple ball query on every tree: up to 2.2 times on the baseline (93.7 against 43.0 per query, 100,000 uniform points, radius 0.5 percent) and 12 to 49 percent more on tower32. Timed against the kd-tree on the laptop (100,000 points, ball of diameter 0.1), it is 3.0 to 9.6 times slower, where our simple ball query is 2.7 to 3.0 times slower. A likely reason, not tested: it reads the children of every stabbing cell on every skip level, while the simple search makes one short descent. On a 2^32 grid no level is deeper than 32, so the paper's asymptotic bound O(eps^(1-d) log n + k) does not pay at these sizes. The search stays in the code and the tests. (Findings, "Range queries: the box, the paper's ball, and the paper's critical-square search" and "Against a kd-tree (nanoflann), 100,000 points".)

**A rebuild threshold for the tombstone variant.** tombstone32 erases by marking a leaf dead and rebuilds with `bulk_build` once dead leaves exceed a fraction f of all leaves. No threshold tried is both cheaper than tower32 and bounded in memory. Without rebuilding, an erase-and-insert pair costs 337 ns at 100,000 points, the same as the kd-tree, but after n pairs the tree holds 650,000 nodes instead of 325,000 and large boxes are 1.5 to 1.6 times slower. With f = 0.5 a pair costs about what tower32 costs (462 against 419 ns at 100,000 points, 767 against 797 at 1,000,000), and f = 0.25 and 0.1 cost more (495 and 990 ns at 100,000), because a rebuild costs about 220 ns per live point and is paid inside the erase that triggers it. The default of 0.5 is provisional. (Findings, "The tombstone variant: erase cost, query tax and the rebuild threshold".)

## 7. Discussion and limits

- **Solid:** the layout gain (simulated and measured, three point sets, two sizes); the kd-tree's win at nearest neighbour; the large-window win and its cause (the shortcut); the update split.
- **Not solid:** hardware numbers come from one machine and the counters are multiplexed; two seeds; the heat-map row is lopsided (we count, the kd-tree lists each cell); the moving-points radius is a fixed fraction of the domain (about 6 km on the taxi set); the real data sets are 2D (the comparison also runs in 3D, on generated points or a 3-column file, but no 3D numbers are collected yet); the L1 gap and the 100,000-point erase time are unexplained; the shortcut threshold 8 was never tuned.
- **Known data flaws:** insert rows for seed-dependent distributions (2D zipf, 3D clustered and zipf, and the older clustered rows) are artifacts, because the inserted points come from another seed's clusters. The first GeoNames hardware files are labelled with a wrong n; they hold 2,000,000 points. Both are written in the findings.
- **Threats to validity:** nanoflann and PCL's octree (used as a quadtree on z = 0 in 2D, with the real z in 3D) are the only other indexes; there is no comparison with a space-filling-curve array or an R-tree; the quadtree is built with `bulk_build`, which is slower than the kd-tree's build (29 ms against 14 to 18 at 100,000 points).

## 8. Future work

Hardware counters for 3D, kd and application runs; explaining the L1 gap and the erase time; a smaller 3D node; `perf mem` address sampling; vendor events through libpfm; a shortcut inside the kd-tree for a fair large-window comparison; a tuned shortcut threshold; the paper's own nearest-neighbour search (its range search is in the code).

## 9. How to use the app

### 9.1 Install and start

1. Requirements: Linux, a C++20 compiler, CMake 3.20+, Ninja, Node.js 20+ and npm. On Debian or Ubuntu: `sudo apt install build-essential cmake ninja-build nodejs npm`.
2. `make build` builds the C++ in Release. `make test` runs all tests. `make serve` builds the website and serves it at http://127.0.0.1:8080.
3. For development, leave `make serve` running and run `npm run dev` inside `frontend/` (hot reload; `make web` does the same from the repository root and proxies `/api` to port 8080).
4. From another computer on your tailnet: `make serve HOST=<the PC's Tailscale IP>` and open `http://<that IP>:8080`. For hot reload run `npm run dev -- --host <that IP>` inside `frontend/` and open port 5173. Neither server has a login, so anyone on the tailnet can run benchmarks.
5. The server caps its memory at 6 GB so that one request that is too big gets an error (status 507) and not the kernel's out-of-memory kill. Start `build/sqt_server --max-mem-gb N` to change it (0 removes the cap).
6. Hardware counters need `sudo sysctl kernel.perf_event_paranoid=1` (2 or lower works). Without it every counter shows "n/a" and the simulator still works. For stable timings use the `performance` governor: `sudo cpupower frequency-set -g performance`.

**What the two sudo commands do.** Both change a system-wide setting, so they need root, and neither is part of the program itself.

- `sudo sysctl kernel.perf_event_paranoid=1` sets the kernel knob that decides what an unprivileged process may measure with the hardware counters (`perf_events`). The value -1 removes all restrictions, and higher values allow less; the kernel warns that open access can leak sensitive data about the monitored programs, which is why it is locked down by default. Counters stay readable only while the value is low enough, so a value that is too high gives the "n/a" in the app. The change is lost at reboot unless it is also written to a sysctl configuration file. Reference: [Perf events and tool security](https://docs.kernel.org/admin-guide/perf-security.html) (Linux kernel documentation).
- `sudo cpupower frequency-set -g performance` selects the `performance` CPU frequency governor, which holds the CPU at its highest frequency instead of letting it speed up and slow down with load. A changing clock would add noise to the timings, so the benchmarks use a fixed one. Reference: the [cpupower-frequency-set manual page](https://man.archlinux.org/man/extra/cpupower/cpupower-frequency-set.1.en) (`-g` sets the governor) and the kernel's [CPU Performance Scaling](https://docs.kernel.org/admin-guide/pm/cpufreq.html) guide.

### 9.2 The five tabs

The page has five tabs: Quadtree, Octree, Memory, Compare variants and Compare with libraries. Only the Quadtree tab has the controls column on the left; the arrow button at the top right collapses it. The tab is kept in the URL (`#quadtree`, `#tree3`, `#memory`, `#results`, `#kd`); the older links `#explore`, `#layout`, `#curves` and `#compare` open the nearest tab.

**Quadtree** (`#quadtree`) looks at one run.

1. *1 Tree:* choose Points, Distribution, Tree (baseline, compact32, tower32), Node placement (malloc, arena, scatter) and Seed, then press **Build tree**. The numbers under it are the points, the skip levels and the depth.
2. *2 Operations to trace:* pick an operation (locate, insert, delete, approximate range as box or ball, approximate nearest neighbour), how many, the query points (uniform or at stored points), epsilon and the range side, then press **Run operations**.
3. *3 Cache model:* "this machine" (its L1, L2, L3) or the ideal cache (block size B, cache size M). It shows the misses per operation.
4. *4 Inspect one operation:* pick an operation number and step through its accesses. Each shows the node, its skip level, its address and which cache level served it.
5. The main view is the skip quadtree itself: one skip level at a time as a flat quadtree on a canvas, a build replay (step, play, speed, point size), a strip of pictures of the levels, and a side panel that shows the quadtree of the shown level as a node diagram or a list (the "Tree view" dropdown). Misses colour the cells, and the path of the selected operation is drawn over them.
6. Both side panels can be collapsed. (The memory map and "Address over time" of earlier versions were removed on 2026-11-26.)

**Octree** (`#tree3`) shows a small 3D tree. Choose the points (up to 20,000), the distribution, the variant (baseline, compact32, tower32), the query (locate, nearest neighbour, range) and where it is, and the skip level drawn, then press **Load**. The cells and points the query reads are orange. It needs WebGL.

**Memory** (`#memory`) compares the memory layout of the baseline with tower32 or compact32 for the same tree and query. Choose the points (up to 1,000), the distribution, the seed, the query, the baseline's node placement (arena, malloc, scatter) and the colouring (none, skip level, tower), then press **Load**. Each canvas cell is one cache line, and the stripes in it are the nodes in the line; the lines the query reads are outlined, in order. Scroll to zoom, drag to pan, double-click to fit. Load builds both trees on the server and rebuilds the Quadtree tab's tree afterwards.

**Compare variants** (`#results`) puts our tree variants side by side over many runs.

1. The sweep form runs experiments from the page: point counts, **Dimension** (2D also measures hardware counters; 3D is simulated only), variants, operations, distributions, node placement, ideal B and M and seeds. Press **Run sweep**. Large point counts with counters take about a minute each.
2. *Result sets* lists the saved files in `results/` and this session's sweeps. Tick the ones to overlay. Series from different hosts carry the host name.
3. The card's dropdown picks the view: a metric against n (misses, time, counters), where the misses are by skip level, locate cost as the tree is updated, or the update-and-query workload.

**Compare with libraries** (`#kd`) is the comparison with nanoflann's kd-tree and PCL's octree.

1. The runner has three steps. **Data:** generated points (2D or 3D) or one of "My data sets", where a CSV file of two or three columns can be uploaded. **Trees:** kd leaf size, seeds and whether PCL's octree runs too (its depth is automatic or a number up to 16). **Run:** a name for the run and the **Run comparison** button. Point counts, distributions and queries (at stored points or uniform) are chosen in the first steps.
2. The bar chart shows the quadtree's time divided by the kd-tree's for each query kind; below 1 means ours is faster. Where PCL ran, a second amber bar gives PCL's time divided by the kd-tree's, and the "drawn against the kd-tree" menu shows the quadtree, PCL or both. The "result set" dropdown lists every comparison saved in `results/`.
3. The quadtree wins from about 1,000,000 points, on clustered sets and on boxes of side 0.1; the default of 100,000 uniform points is where the kd-tree looks best. Runs are slow at that size and up: 2,000,000 points took 104 s on uniform points and 655 s on clustered ones, and the server answers nothing else meanwhile. One run needs about 1.3 GB at 2,000,000 points, and PCL at depth 16 on 1,000,000 points 1.9 GB.

### 9.3 Experiments from the command line

`build/sqt_bench --help` lists every option. The scripts used for the report:

| What | Command |
| --- | --- |
| simulated and measured misses for the four layouts | `scripts/run_step5_hw.sh 2` |
| simulated miss sweeps on five distributions and 3D | `scripts/run_step5_sweeps.sh` |
| update split, shortcut on and off | `scripts/run_step1.sh 2`, `scripts/run_step2.sh` |
| applications on GeoNames and taxi | `scripts/run_step3.sh`, `scripts/run_step3b.sh` |
| tombstone | `scripts/run_tombstone.sh` |
| any one run | `build/sqt_bench --mode both --dist uniform --n 100000 --variant tower32 --alloc arena --op locate --pin 2` |
| quadtree, kd-tree and PCL octree | scripts/run\_pcl.sh |

Each command writes one `results/<host>-<time>.json`. Pin to one CPU, keep the machine quiet, cap memory with `ulimit -v`, size range boxes to the data, and wait a second between commands. Add a row to `docs/results-index.md` for every new family of files; `make check-docs` fails otherwise.

### 9.4 Reading a result

- "L1 sim" and "LLC sim" are simulated misses per operation; "L1 hw" and "LLC hw" are counter values from the untraced tree. "n/a" means the counter could not be read; it is never zero.
- Times are wall-clock nanoseconds per operation (median of the repeats). Trust ratios between rows of one run more than absolute values.
- A label ending in "seed N" belongs to one seed; the pages group the seeds of a set and average them.

## 10. Use of AI in this project

This project used AI throughout, to build quickly and to iterate through many different approaches. The assistant was Claude Code (Anthropic); 134 of the repository's 149 commits carry its Co-Authored-By line (counted 2026-12-01). It helped to create the tools (the benchmark runner, the web app and its views), to implement the algorithms (the five tree variants, the one-pass build, the whole-cell shortcut, the tombstone variant) and to suggest what to try next. It did not decide what the project is about. That stayed with me.

**It needs supervision, on the direction and on how things look.** An assistant tends to optimize for the task in front of it and not for the longer aim. Over a long session it also loses context, and then it can start doing something different from what we set out to study. Good guard rails and good tools are what keep this under control, and they matter more than any single prompt.

**An example of direction (2026-11-03).** Our first range query used the skip levels once, to find the smallest cell that contains the query, and then walked level 0 like an ordinary quadtree. That is simpler to write and to keep identical across four trees, but it is not the paper's search, and the skip levels are what the paper is about. When I asked the assistant to check the implementation against the paper, it reported the difference and offered to leave it as it was. I did not accept that. I asked for the paper's search, with the box query kept as an extra, and then for it to be ported to every variant. The excerpt below is lightly corrected for typos and shortened.

> **Me:** You also said in the limitations about the simplified queries. How simplified is that? Could you check with the paper and make sure that the implementation matches the paper? Otherwise it will differ from the original paper. Furthermore, if we decide to detach from that, explain why we did so, what the benefit is and what the trade-off is.
>
> **Assistant:** Range query: ours differs. \[...\] Ours uses the skip levels only to find the smallest cell containing the box, then walks level 0 directly. \[...\] The alternative is to implement the paper's range query in the baseline and in all three variants. That is a lot of extra work, and I'd only do it if your supervisor wants it.
>
> **Me:** Could we implement the paper's query region of a range query instead? In essence follow the paper's ring query. Create a new method, still keep the current axis-aligned box as an extra, right? Does that sound good?
>
> **Me (35 minutes later):** Could you try porting the paper's search to the variants, since we want to see how it performs as well, right?

The paper's critical-square search is now in the baseline and in the three compact variants, and the findings compare it with the simple walk. At these sizes it reads more nodes than the simple walk (1.1 to 2.2 times as many accesses in the first measurement), which is a result in itself, and one we would not have without insisting on it.

**Guard rails.** They are written down in `AGENTS.md`, which the assistant reads at the start of each session, and most of them are enforced by the code and not only stated:

- *The tracer cannot be bypassed.* Node fields are private and every access goes through one wrapper that reports it, so an untraced read does not compile.
- *Tests.* Every operation of every variant is compared with a brute-force set on all distributions, in 2D and 3D, with the tree's invariants checked, and under the address and undefined-behaviour sanitizers.
- *Measurement rules.* Hardware counters come only from the untraced Release build; a counter that cannot be read is reported as missing, never as zero; no machine-specific compiler flags.
- *Records.* Every decision is an entry in `docs/decisions.md` with its reason and evidence, every finding names the command and result files behind it, and `make check-docs` fails when a result file is not in the index.
- *Switches that test an explanation.* With `--shortcut off`, a claim of the form "this is due to the shortcut" is one run with it on and one with it off, on the same data.
- *Rules added after failures.* A benchmark run without a memory cap got the whole assistant session killed (2026-11-23), and the `--n` option was ignored for CSV input, so four result files labelled 100,000 and 1,000,000 points held 2,000,000. Both are now rules in `AGENTS.md`.
- *Unattended work.* On 2026-11-22 several agents worked on separate branches while I was away. They left a handoff file (`docs/handoff-2026-11-22.md`) that lists what to check and what went wrong, and nothing reached `main` before I had read it.

The checks also caught the assistant's own mistakes. The rule that decides when the whole-cell shortcut fires passed every test on generated data, but it never fired on the NYC taxi data: the windows tied the kd-tree where the GeoNames windows won by 3 times. A real data set exposed a bug that generated data could not (section 3.3).

**How the work changed.** At the start most of the effort went into implementation. With the assistant doing much of that, the effort moved to the questions that matter more: what to measure, whether a result is real, and what it means. The visualisation tools were part of this. Watching a query move through the skip levels, and seeing how the nodes sit in cache lines, helped me understand the algorithm.

**The interface still needs a human eye.** The assistant produced working screens quickly, but not always readable ones. The tools had to be tuned so that they show the information correctly, without clutter and without confusing the reader. Some examples:

| First version | Changed to | Why | Commits |
| --- | --- | --- | --- |
| box side 0.1, aspect 1 | box 10% × 10% · area 1% | A side of 0.1 is easy to read as a tenth of the area; it is a tenth of the width, which is 1% of the area. | ee5f7ac, 987e4b5 |
| two bars called "nearest neighbour" | the second is "nearest neighbour after updates" | Two bars with one name. | a019039, a3d4806 |
| labels with width, area and aspect | shortened | They overflowed the axis. | 987e4b5 |
| a memory map, Address over time, and a layout view coloured by skip level | one layout view, plain by default, at most 1,000 points | Two pictures of one thing, too busy; past about a thousand points the cache-line cells are too small to tell apart. | decision 2026-11-26 |
