# Cache cost of a point location: what is proved for tower32, and why a van Emde Boas order does not help

2026-11-30. Proofs are the builder's (an assistant's, from this session) and have not been read by anyone else: the
report marks them `[CHECK]`. Numbers are from `sqt_bench --mode layout` (commands in `docs/findings.md`, "Van Emde Boas
order: what-if at three sizes"). What is proved, what is argued and what is only measured is said for each claim.

## Model and notation

- Ideal-cache model: blocks of `B` bytes. **Cost of a search = the number of distinct blocks it touches, starting
  from a cold cache** (`D_B(q)`). With a cache that holds the blocks of one search (a few dozen), a cold cache is
  exactly the number of transfers; a warm cache can only lower it.
- `n` points on the grid; levels `0..L`; a point of level `i` reaches level `i+1` with probability 1/2 (independently);
  `T_i` is the compressed quadtree of the points of level `i`. `L = log2 n + O(1)` in expectation.
- An internal node is `s = 32` bytes (2D). A *cell* is the square a node stands for. The **tower** of a node `v` of
  `T_0` is `v` and its copies on levels `1..h(v)` (the same cell, joined by `down`); it is `w(v) = s (1 + h(v)) <= s (L+1)`
  bytes. `m(v)` is the number of points under `v` in `T_0`; `W(v)` is the total size of the towers of the nodes in the
  subtree of `v` (internal nodes only; leaves have their own pool and are read at most once at the end of a search).
- `q` is a query point, `P = (v_0, ..., v_d)` the path of `T_0` from the root to the cell of `q` (`d` is its depth,
  `W(v_0) >= W(v_1) >= ...`). `N(q)` is the number of nodes the search visits.
- **tower32** (`relayout()`, `bulk_build`): the nodes of `T_0` in depth-first order (children in slot order), each
  followed directly by its copies up the levels. Valid for a freshly built or relaid-out tree; updates move nothing
  until the next `relayout()`.

## Facts about the structure

**F1 (nesting).** Every cell of `T_i` is a cell of `T_{i-1}`. *Proof.* A cell is a node of `T_i` when at least two of its
four quadrants hold points of level `i`; those points are also points of level `i-1`. (This is why `down` exists.)

**F2 (a search stays on one path).** Every node that a point location for `q` visits has a cell that contains `q`, so by
F1 its copy in `T_0` is on `P`. *Proof.* The search moves from a node to the child that contains `q`, or by `down` to
the same cell. So the visited nodes are the towers of cells of `P`.

**F3 (expected work; the paper's theorem, not ours).** `E[N(q)] = O(log n)`: `L = O(log n)` levels and an expected `O(1)`
nodes on each (Eppstein, Goodrich and Sun 2008). Measured: 36.4 nodes at 100,000 points, 44.0 at 1,000,000 (baseline).

**F4 (contiguity).** In tower order the subtree of `v` in `T_0`, with every copy of every cell in it, is one interval of
the internal-node pool of `W(v)` bytes. *Proof.* A depth-first order lists a subtree in one run, and the copies stand
inside the run of their base node.

**F5 (size of a subtree).** `W(v) >= s (m(v) - 1)/3` always (a node has at most 4 children, so `m` leaves need at
least `(m-1)/3` internal nodes), and `W(v) <= s * sum over the points x under v of (1 + top level of x)`, whose
expectation over the heights is `2 s m(v)`.

## Result 1: the bound for any layout

`E[D_B(q)] <= E[N(q)] = O(log n)` for every B and every layout: one block per visited node at most. This is the
bound of the report's section 4 and the only one that holds for the baseline.

## Result 2: tower32, upper bound (proved)

**Theorem 1.** Let `h_B(q)` be the number of cells of `P` with `W > B` ("heavy"). In a tower-order layout,

    D_B(q) <= 3 + h_B(q) * (2 + s (L+1) / B),    and always D_B(q) <= N(q),

where `D_B(q)` is the number of distinct blocks of `B` bytes the point location of `q` touches and `N(q)` the number of
nodes it visits (a search never touches more blocks than nodes).

*Proof.* The subtree of a cell lies inside the subtree of its parent, so `W` does not increase along `P` and the heavy
cells are a prefix `v_0..v_{h-1}` of `P`; `v_h` is the first cell that is not heavy (if there is none, group 2 is
empty). By F2 every visited node is in the tower of a cell of `P`. Sort the visited nodes into three groups.

1. *Nodes in the tower of a heavy `v_j`, `j < h`.* A tower has at most `L+1` nodes of `s` bytes, so it is one interval
   of `w(v_j) <= s (L+1)` bytes. An interval of `l` bytes touches at most `2 + l/B` blocks (at most `l/B` blocks lie
   wholly inside it, plus a partial block at each end). The `h` heavy cells cost at most `h (2 + s (L+1)/B)`.
2. *Every other visited node.* These are in the towers of `v_h` and the cells below it, so in the subtree of `v_h`, one
   interval of `W(v_h) <= B` bytes (F4): at most 2 blocks.
3. *The leaf* read at the end (leaves have their own pool): at most one more block.

Add up: `D_B <= h (2 + s (L+1)/B) + 2 + 1`. Blocks shared between groups are counted twice, which only loosens the
bound. `[]`

When `B >= s (L+1)` (about 700 bytes at a million points) the factor is at most 3. Below that, the tower is longer than
a block and `N(q)` is the better bound; this is why at B = 64 a locate touches about two thirds of the nodes it visits
(18.5 blocks for 27.8 nodes, report section 4) and not fewer.

**Dimension.** `D` is the dimension (2 in the report's experiments; a node has at most `2^D` children). F5 becomes
`W(v) >= s (m-1)/(2^D - 1)`: building the tree from one leaf, each internal node replaces a leaf by at most `2^D`
children, a net gain of at most `2^D - 1` leaves. The upper bound `E[W(v)] <= 2 s m` does not depend on `D`. Theorem 1
does not use the number of children. Corollary 2 and Proposition 3 below are written for `D = 2`; for general `D` replace
4 by `2^D`, 3 by `2^D - 1` and `log_4` by `log_{2^D}`.

**Corollary 2 (expected cost).** Let `m(v_j)` be the number of points under `v_j`, and `B >= s (2 log2 n + 1)`. For any
point set, over the random heights,

    E[D_B(q)] <= 3 + 3 * sum_j min(1, 2 s m(v_j) / B) + O(1).

If the points are evenly spread, meaning the subtree at depth `j` holds at most `c n / 4^j` points for a constant `c`
(a uniform set), then **E[D_B] = O(log_4(n s / B))**. This does not cover clustered sets, where a long stretch of `P` can
hold most of the points and the sum can be larger.

*Proof.* (1) `T_0`, `P` and every `m(v_j)` depend on the points only; the heights are independent of them, so only
`W(v_j)` and `L` are random. (2) By F5, `E[W(v_j)] <= 2 s m(v_j)`, so by Markov's inequality
`Pr[W(v_j) > B] <= min(1, 2 s m(v_j) / B)`; `h_B` is a sum of indicators, so `E[h_B] <= sum_j min(1, 2 s m(v_j)/B)`.
(3) A point has height at least `i` with probability `2^-i`; with `l = floor(2 log2 n)`, a union bound over the `n` points
gives `Pr[L > l] <= n 2^-(l+1) < 1/n`. If `L <= l` then `s (L+1) <= B`, the factor in Theorem 1 is at most 3 and
`D_B <= 3 + 3 h_B`. If `L > l`, `D_B <= N(q) <= T`, the number of nodes of the whole structure. Each level has fewer
internal nodes than points, so `T <= sum_x (2 + H_x)` over the points `x` with heights `H_x`, and the bad event is
inside the union of `{H_y > l}`. For `y != x` the heights are independent and `E[2 + H_x] = 3`, so
`E[(2 + H_x) 1[H_y > l]] = 3 * 2^-(l+1)`; for `y = x` it is `(l + 4) 2^-(l+1)`. Summing over at most `n^2` pairs with
`2^-(l+1) < n^-2`, the bad case adds less than `3 + (l+4)/n = O(1)`. This gives the first bound for any point set.
(4) For evenly spread points the `j`th term is at most `min(1, 2 c s n / (B 4^j))`. With `j* = log_4(2 c s n / B)`, the
terms with `j <= j*` are at most 1 each (at most `j* + 1` of them) and the rest form a geometric series of ratio 1/4;
the worst case is an integer `j*`, with sum `j* + 1 + 1/3 = j* + 4/3`. So `E[D_B] <= 3 (log_4(2 c s n / B) + 4/3) + O(1)
= O(log_4(n s / B))`. `[]`

It falls by one level (about 1 or 2 blocks) each time B is multiplied by 4. That is `log(n/B)`, not `log n / log B`: the
layout is cache-oblivious (it never reads B), but it is not O(log_B n).

**Proposition 3 (the bound is tight for this layout, proved).** Take a complete quadtree (`n = 4^k` points on a grid,
`q` uniform among the points) in tower order. For `B >= s` and `n s / B >= 2^8`, `E[D_B] >= (3/8) log_4(n s / B)`.

*Proof.* Let `v_0..v_k` be the cells of `P`, with `m(v_j) = n / 4^j`. (1) At each cell the query goes to each of the 4
children with probability 1/4, independently, so the slot index `c` is `>= 1` with probability 3/4. (2) The depth-first
order writes a node, then the whole subtree of its child in slot 0, then slot 1, and so on, so the child in slot `c >= 1`
starts at least `W(child_0) >= s (m(v_{j+1}) - 1)/3` bytes after `v_j` (F5). (3) Addresses increase along `P`. If that
distance exceeds `B`, the child is in a later block than `v_j` and every cell before it, so the step touches a new block;
this is the case when `m(v_{j+1}) > K`, with `K = 3B/s + 1`. With the first block, `D_B >= 1 + #{such steps}`. (4) The
condition on `j` is fixed and the step has `c >= 1` with probability 3/4, so by linearity
`E[D_B] >= 1 + (3/4) #{j : m(v_{j+1}) > K}`. Since `m(v_{j+1}) = n / 4^{j+1}`, the condition holds exactly for the `j >= 0`
with `j + 1 < log_4(n/K)`, at least `log_4(n/K) - 1` values. For `B >= s`, `K <= 4B/s`, so `log_4(n/K) >= log_4(n s / B) - 1`
and the count is at least `log_4(n s / B) - 2 >= (1/2) log_4(n s / B)` when `n s / B >= 2^8`. Hence
`E[D_B] >= (3/8) log_4(n s / B)`. `[]`

## Result 3: a layout that keeps the levels apart cannot be logarithmic in B (proved)

**Theorem 2.** Call a layout *level-separated* if no block holds nodes of two different levels, except at most one block
at each boundary between two levels (the `bfs`, `dfs` and `veb` orders of `bench/layout.hpp` lay out one level after the
other, so they are). Then every point location, for every `B` and every order inside the levels, has

    D_B(q) >= (L_q + 1) / 2,    where L_q is the top level.

*Proof.* The search descends from the top level to level 0 through `down`, so it visits at least one node on each of
the `L_q + 1` levels. A block serves one level, or two at a boundary: at least `(L_q + 1)/2` blocks. `[]`

With `E[L] >= log2 n - 1` this is Omega(log n) and does not depend on B: **no order inside a level, van Emde Boas
included, can give O(log_B n) for a level-separated layout.** What the in-level order can change is the part of the
cost that is a step inside a level, about half of the visited nodes (F3: about 2 per level). That is what the table
shows: from allocation order to `dfs` or `veb` the misses fall by at most about 40 percent (10.56 to 6.42 at B = 4,096, n = 100,000, 64-byte nodes), and at B = 256 they rise.

This is a cold-cache statement. With a cache of M bytes the top levels (whose nodes total less than M) stay in it; the
levels below keep paying (the report's "model that fits", `log2(1.6 n b / M)` levels), and the same counting applies to
them for a uniformly random query. That second step is an argument, not a proof.

## Result 4: a van Emde Boas order over the towers (proved bound, and where it starts to pay)

Lay out `T_0` by the recursive height split of `layout.hpp` (`veb`), with each tower inline (`tower-veb`).

**Proposition 4.** Let `g = floor(log_4(3B / (s (L+1))))` and suppose `g >= 1`. Then for a path of depth `d`

    D_B(q) <= 4 (d + 1) / g + 4.

*Proof.* A piece of height `h` holds at most `(4^h - 1)/3` cells of at most `s (L+1)` bytes, which is at most `B` when
`h <= g`; a piece is contiguous by construction. Take the finest level of the recursion whose pieces have height at most
`g`. The level above them had pieces of height more than `g`, and the split gives each part at least half, so these
pieces have height `>= g/2`. A path leaves a piece only after crossing its full height, so it meets at most
`2(d+1)/g + 2` pieces, each in at most 2 blocks. `[]`

This is a bound in terms of the depth `d` (not of `n`) and holds for any tree shape. It beats the trivial `D <= d + 1`
only when `g > 4`, that is `B > 1024 s (L+1) / 3`, which is about 240 KB at a million points (`s (L+1) = 700`), because
the tallest towers, near the root, are `Theta(log n)` times bigger than a node and that is what a block must be compared
with. A weighted split, which gives the few tall towers their own treatment, would lower the threshold; we did not work
it out. For blocks of 64 B to 4 KiB the provable gain is nil. The measurements agree (next section).

## What the what-if runs show (not proved; 16-byte leaves, 32-byte nodes, ideal cache M = 1 MiB)

Misses per locate; `tower-veb` against `tower-dfs`:

| n | B = 256 | B = 1,024 | B = 4,096 |
|---|---|---|---|
| 100,000 | 3.63 / 3.62 | 3.08 / 3.21 | 2.63 / 2.98 (-12%) |
| 1,000,000 | 8.02 / 7.55 | 6.04 / 6.35 | 5.03 / 5.91 (-15%) |
| 4,000,000 | 10.45 / 9.82 | 8.41 / 8.19 | 6.32 / 7.60 (-17%) |

(each cell is `tower-veb` / `tower-dfs`). Plain `veb` is not better than plain `dfs`: at M = 32 KiB it is worse by 3 to 34 percent in every row with
B >= 256 (for example 12.41 `dfs` against 16.60 `veb` at B = 4,096, 16/32-byte nodes, n = 100,000), and at M = 1 MiB it
is within 10 percent either way (8.43 `dfs` against 9.27 `veb` at 1,000,000 points and B = 4,096; 9.36 against 9.23 at
B = 256 with 64-byte nodes). Reading:

1. **In-level orders.** Theorem 2 predicts no help beyond the within-level steps, and `veb` is no better than `dfs`
   because both leave the cross-level `down` hops unfixed. Proved, and consistent with the data.
2. **Tower orders.** `tower-veb` is level with or slightly worse than `tower-dfs` for B up to 1,024 and 12 to 17 percent
   better at 4,096, a gap that grows slowly with n (12, 15, 17 percent at 100,000, 1,000,000, 4,000,000 points). The
   growth is what the log n against log n / log B difference predicts; its size is far below the factor `log_4(B/ ...)`
   of an ideal vEB, and Proposition 4 gives the reason in the worst case: a tower is `s (L+1)` bytes, which is as large
   as a block for B up to a few KB. Argued, not isolated by an experiment: a second reason is that the ideal cache holds
   the top of the tree (the heavy cells number about `2 n s / B`; they fit in M when `n <= M B / (4 s^2)`, about a
   million points at B = 4 KiB, M = 1 MiB). A run at M = 32 KiB (8 blocks of 4 KiB, which breaks the tall-cache
   assumption `M >= B^2`) gives the same sign at B = 4,096: -10 percent (64-byte nodes) and -17 percent (16/32-byte nodes).
3. **Not tested:** a real vEB-ordered tree (the runs rewrite the baseline's trace, so they show what a layout could
   gain, `docs/architecture.md`), other distributions, the hardware counters, and sizes above 4,000,000.

## What it would take to be O(log_B n)

Not done, and not part of the project. A layout that reaches O(log_B n) must (1) not keep levels apart (Theorem 2),
(2) treat a cell with its tower as one unit whose size is `Theta(log n)` nodes, so its blocks must be larger than that
(Proposition 4), (3) have a shallow `T_0` (the bound is in `d`, which can be large for clustered or skewed data; a
centroid-style decomposition of `T_0` would be needed), and (4) be rebuilt after updates (vEB order is static). The
points in Morton order in a cache-oblivious B-tree give O(log_B n) point location directly but are not a skip quadtree.
