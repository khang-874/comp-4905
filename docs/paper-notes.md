# The data structure

Source: Eppstein, Goodrich, Sun, "The Skip Quadtree: A Simple Dynamic Data Structure for Multidimensional
Data", IJCGA 18(1-2):131-160, 2008. Preprint: arXiv cs/0507049.

## Definitions used in the code

- **Cell**: an aligned square (cube in 3D) of side 2^k. The root cell is the whole domain.
- **Interesting cell**: a cell with points in at least two of its quadrants, or the root.
- **Compressed quadtree**: the tree of interesting cells and points. A chain of cells with a single non-empty
  quadrant is skipped, so the tree has O(n) nodes whatever the point distribution.
- **Skip quadtree**: compressed quadtrees Q_0, Q_1, ... where Q_0 holds all points and each point of Q_(i-1) is
  kept in Q_i with probability 1/2. Every interesting cell of Q_i is also interesting in Q_(i-1), and the two
  copies are linked by a `down` pointer.
- **Search**: start at the root of the top level, descend to the smallest interesting cell containing the
  query, follow `down`, and continue from the same cell one level lower. Expected O(log n) nodes.

## Invariants (checked by `check_invariants`)

1. The root of every level is the whole domain and has no parent.
2. Every non-root internal node has at least two children.
3. A child lies in the quadrant of its parent that its slot index names, and is strictly smaller.
4. `parent` and `child` pointers agree; `nchild` equals the number of non-null children.
5. Level 0 nodes have no `down`; every node of level i > 0 has `down` pointing to a node of level i-1 with the
   same cell. For leaves this means the same point.
6. The number of leaves in level 0 equals `size()`.

## Choices specific to this implementation

- **Integer coordinates.** Points are on a 2^32 grid per axis. A point is a cell with k = 0, so leaves and
  internal nodes share one node type and all geometry is exact. A consequence: the depth of any level is at
  most 32, so the worst case of an uncompressed quadtree is bounded here. `Coord` in `point.hpp` can be widened
  to 64 bits to study deeper trees.
- **A cell is stored by its lowest corner, not its centre.** The paper identifies a square by its centre c and
  half side s, with x inside iff -s <= x_i - c_i < s. Here a cell is `(corner, k)`: `corner` is the corner with
  the smallest coordinate on every axis and the side is 2^k, so `s = 2^(k-1)` and `c = corner + s`. Same squares,
  same quarters (the paper's sign of x_i - c_i is bit k-1 of x_i here), but containment, quadrant and the
  smallest common cell become bit operations (`cell_contains`, `quadrant`, `enclosing_k` in `point.hpp`). The
  field is called `corner`, not `origin`, so it is not mistaken for the paper's centre.
- **One node type, 64 bytes in 2D**: corner (8), k / level / child count / id (8), parent (8), down (8), four
  children (32). Leaves waste the child slots; this is the straightforward baseline, not a tuned one.
- **Insert** links a new interesting cell to its copy one level down by walking up from the point's leaf in
  that lower level.
- **Erase** works top level first, so no `down` pointer ever refers to a freed node.

## Differences from the paper

- **Approximate range query.** The paper finds "critical" cells and uses the skip levels to jump between them,
  giving O(log n + eps^(1-d)) plus output. Here the skip levels are used only to find the smallest interesting
  cell containing the query box; below it the search walks level 0 directly. Results satisfy the same
  guarantee (every point in the box is reported, nothing outside the box grown by eps times its longest side),
  but the access pattern and the cost on deep trees differ from the paper's algorithm.
- **Ball query (the paper's region).** `approx_range_ball(c, r, eps)` uses the paper's query region from Section 5:
  a ball and a ring around it. It reports every point within r and none beyond (1 + eps) * r. Cells that miss the
  ball are skipped, cells inside the ball grown by eps * r are reported whole, the rest are searched. Only the
  region is the paper's; the search is the same as `approx_range` (skip levels find the smallest cell containing
  the ball's bounding box, then level 0 is walked), not the critical-square search with red and green marks.
  `approx_range` (box) is kept next to it. All four trees have it.
- **Critical-square range query (the paper's search).** `approx_range_ball_critical(c, r, eps)` follows Section 5:
  the critical squares are found on the top level, then level by level, carrying the green cells (critical
  squares) and red cells (first cell of each run of cells that cover the same part of the ball) down through the
  `down` links; the search of each level starts at the green cells and turns back at the red ones; on level 0 the
  points under the in-cell children of the critical squares are reported. It returns the same points as
  `approx_range_ball`. A cell is "critical" here when it is stabbing and none of its stabbing children holds all
  of its part of the ball (checked exactly on the integer grid). The marks are kept in tables local to the query,
  not in the nodes, so nodes stay 64 bytes and the reads of those tables are not traced. The test compares the
  critical squares found through the levels with a direct search of level 0.
  First measurement (2026-11-02, throwaway program, uniform 2D points, 300 queries, eps 0.1, node-field accesses
  as traced, not misses): stage 2 makes 1.1 to 2.2 times as many accesses as `approx_range_ball` for n = 10^4 to
  10^6 and radii of 0.05% to 5% of the domain side, e.g. 97 against 82 (n = 10^5, smallest radius) and 284 against
  128 (middle radius). So at these sizes the skip-level search does not save accesses; the paper's bound is
  asymptotic in log n. Simulated misses for all four trees are in `docs/findings.md`; the search is also in
  `compact`, `compact32` and `tower32`.
- **Approximate nearest neighbour.** The skip levels locate the query and supply a first candidate; a
  best-first search over level 0 then stops once no cell can beat the candidate by a factor of 1 + eps. The
  returned point is within (1 + eps) of the true nearest distance. The arXiv version of the paper (cs/0507049v1,
  2005) has no nearest-neighbour algorithm (checked 2026-11-02; it covers point location, insertion, deletion and
  approximate range queries), so there is nothing in it to match. The 2008 journal version could not be found, so
  there is no known paper algorithm to compare this function with.

Point location, insertion and deletion follow the paper. If the project needs the paper's exact query
algorithms as the baseline, these two functions are the ones to replace.
