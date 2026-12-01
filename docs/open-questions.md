# Open questions

Questions that came up while reading the code. Each has what we know so far and how it could be settled.

**Status 2026-12-01.** Answered: 3 (the paper's range search is implemented), 4 and 4a (the tag bit and the small
leaves of `compact` and `compact32`; findings "Compact tree, stage 1"), 6 (3D in the simulator) and the reading plan.
Still open: 1 and 2 (listed in `docs/plan.md`). Out of scope: 5. R1 and R2 are related work the report cites.

## Range query

1. **Do the skip levels pay off for the start of a range query with 32-bit coordinates?**
   `approx_range` calls `locate_all(a, b, path)` to find `path[0]`, the smallest stored level-0 cell containing the
   box. Calling `range_visit(roots_[0], ...)` directly gives the same answer but walks the level-0 chain from the root.
   The depth of any node is at most 32, because `k` starts at 32 at the root and strictly decreases to 0 at a leaf.
   `locate_all` costs a few steps per level over about log2 n levels, which may not be below 32.
   *Settle by:* run both starts under the tracer and the cache simulator on uniform and clustered data, for several n,
   and compare accesses and simulated misses.

2. **Does the result of `approx_range` depend on the random seed?**
   Level 0 is a compressed quadtree whose shape depends only on the point set, and the search below `path[0]` walks
   level 0, so the reported set should not depend on the seed. Only the cost of finding `path[0]` should.
   *Settle by:* build two trees from the same points with different seeds and compare the reported sets.

3. **Why is the range query simplified relative to the paper?**
   The paper jumps between critical squares across levels and proves O(log n + eps^(1-d)) plus output. This repo
   uses the skip levels once and then walks level 0, so it has no such bound. Our guess is that the project is about
   cache behaviour, not the bound, but that is a guess.
   *Settle by:* check `docs/paper-notes.md` and ask the supervisor.

   Answered 2026-11-30 for the range query: the paper's ball query and its critical-square search are implemented
   (`range_ball`, `range_critical`) and compared with the box walk (findings, "Range queries: the box, the paper's ball, and
   the paper's critical-square search"). The nearest-neighbour query is still the simplified one.

4. **What does `report_all` still read from memory?**
   It tests no points against `r`, but it follows every child pointer under the cell and reads every leaf to get its
   point. This is where node layout should matter most for range queries.
   *Settle by:* explain it from the code (next in the reading plan), then measure range queries with different
   allocators.

   Answer so far: for each child it does a slot read (`Mem::child`, 8 bytes in the parent) and a header read
   (`Mem::head`, bytes 0-15 of the child). A cell with 4 leaf children touches 5 nodes, so up to 5 cache lines. Of each
   leaf's 64 bytes, at most about 9 are used (`k`, and `corner` when points are collected); a count-only query needs
   only `k`.

4a. **Which layout change cuts the waste in `report_all`?** Ideas, none tested:
   - Mark leaves in the parent's child pointer (a spare pointer bit), so a leaf need not be read to learn it is a
     leaf. A count-only query could then skip leaves entirely.
   - Smaller leaf nodes without `down` and `child[]` (about 16-24 bytes), so 2-4 leaves share a cache line.
   - Store several points together in a bucket, or place children next to their parent, so one line load serves
     many points. Range queries read many nearby nodes in a row, so this should pay off most there.
   *Settle by:* count the distinct lines `report_all` touches and the bytes used in each, using the tracer and cache
   simulator, before building any variant.

   Answered: the first two ideas became `compact` (the tag bit) and `compact32` (8-byte leaves); the third became the
   tower order and the whole-cell shortcut (findings "Compact tree, stage 1", "Reporting a whole cell as one run of the
   Morton order").

## Use cases

5. **Is a quadtree or octree better than a kd-tree for LiDAR-style box and voxel queries?**
   Not settled. Voxel grids and octrees are common for occupancy maps and voxel downsampling, and hash grids are
   often used for the voxel step. kd-trees are common for nearest-neighbour search on raw points. The skip quadtree
   is a dynamic point-set structure, not an occupancy octree.
   *Settle by:* only an empirical comparison could say. Out of scope unless the paper needs it.

6. **Does the cache behaviour carry over to 3D?**
   The code is generic in `D` and the tests run `D = 3`, but bench, server and frontend wire only `D = 2`.
   *Settle by:* wire `D = 3` into bench (listed under "Not done yet" in `AGENTS.md`).

   Answered 2026-11-30 for the simulator: `--dim 3` works in modes `sim`, `breakdown` and `kd`, in server sweeps and in the
   Octree tab (findings, "Step 5: miss sweeps on five distributions, and 3D"): the compaction gives the whole gain and
   the tower order adds almost nothing, because a 3D node is a full 64-byte line. Hardware counters in 3D are not done.

## Related work

R1. **Skiplists with Foresight: Skipping Cache Misses** (Cory, Sulimany, Petrank, Technion; arXiv 2606.13321,
   June 2026). Read on 2026-11-01: abstract, introduction, preliminaries, the space-overhead section and parts of
   the evaluation, not the whole paper. Check the details against the paper before citing them.
   - *Foresight:* each node stores a copy of its successor's key at every level, so a search decides to move right
     or go down without loading the next node. The authors estimate new node accesses per level fall from 1 to 0.5;
     they report up to 45% higher throughput in microbenchmarks and up to 15% end to end in DBx1000. Cost: 8 bytes per
     next-pointer (12.5% to 60% relative space overhead depending on the design) and keys of at most 8 bytes; much of
     the paper is about keeping the copy consistent under concurrent updates.
   - *Towers:* the paper distinguishes array-based towers (one contiguous node per element across levels) from
     linked-list-based towers (one node per level plus a down pointer) and says array-based towers "typically provide
     better locality". Our skip quadtree is the linked-list kind (a node per level with `down`); keeping a cell's
     copies adjacent is the quadtree version of an array-based tower. That is not new, so the paper should not claim it.
   - *Relation to this project:* copying a child's cell into its parent is the Foresight idea. In the compact tree the
     tag bit (leaf or not, in the reference) already gets most of it; copying the corner and size would save at most
     about 0.8 of 14.33 L1 misses per locate (`docs/findings.md`). The 1 to 0.5 estimate is for skiplists and has not
     been re-derived for a quadtree.
   *Settle by:* if the paper compares with Foresight, cite it for storing neighbour information in the node already
   read, report the tag bit as a lighter form of it, and report the stage-2 estimate as a negative result.

R2. **dminor/skip-quadtree** (Daniel Minor, GitHub, C++, header-only; last commit 2013). Read on 2026-11-02:
   `include/skip_quadtree.h` closely, the rest skimmed; not compiled or run. The only open-source skip quadtree found
   so far (no systematic search was made), and it does not fit this project:
   - *Static:* the tree is built once from an array of points in the constructor; there is no insert or erase.
     Operations are `locate` and approximate k-nearest-neighbour; no range query.
   - *Representation:* `double` coordinates with the root fitted to the data; a cell is midpoint plus radius. Each
     node has `above`, `below`, `parent`, `ancestors` (an array of 2d pointers) and `nodes` (an array of 2^d
     children), the last two allocated separately; a leaf points to a point stored elsewhere.
   - *Skip levels:* built bottom-up after the base tree, promoting each leaf with probability 0.5 via `rand()`.
   - *Cache work:* none. Its readme says it "is not competitive with kd-trees".
   Using it would have meant rebuilding it to add updates and access tracing, so the baseline here was written
   from the paper. Mention it as related work: an existing, pointer-based, static implementation of the same paper.
   Not measured; do not claim our baseline is faster or smaller than it without running both.

## Reading plan (done in the first weeks)

7. What does `tests/test_skip_quadtree.cpp` compare the tree against, and why does it run several `dist` and
   `alloc_name` values?
8. After that, the measurement side: `sim/cache_sim.*`, `run_simulated` in `bench/experiment.cpp`, and
   `docs/measurement.md`.
