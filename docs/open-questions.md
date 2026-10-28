# Open questions

Questions that came up while reading the code. Each has what we know so far and how it could be settled.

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

## Use cases

5. **Is a quadtree or octree better than a kd-tree for LiDAR-style box and voxel queries?**
   Not settled. Voxel grids and octrees are common for occupancy maps and voxel downsampling, and hash grids are
   often used for the voxel step. kd-trees are common for nearest-neighbour search on raw points. The skip quadtree
   is a dynamic point-set structure, not an occupancy octree.
   *Settle by:* only an empirical comparison could say. Out of scope unless the paper needs it.

6. **Does the cache behaviour carry over to 3D?**
   The code is generic in `D` and the tests run `D = 3`, but bench, server and frontend wire only `D = 2`.
   *Settle by:* wire `D = 3` into bench (listed under "Not done yet" in `AGENTS.md`).

## Reading plan

7. What does `tests/test_skip_quadtree.cpp` compare the tree against, and why does it run several `dist` and
   `alloc_name` values?
8. After that, the measurement side: `sim/cache_sim.*`, `run_simulated` in `bench/experiment.cpp`, and
   `docs/measurement.md`.
