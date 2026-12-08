# Architecture

```
            +-------------------- backend (C++) ---------------------+
            |                                                         |
 workload ->|  SkipQuadtree<D, Tracer> --events--> cache simulator    |
            |        |  (NullTracer)                                  |      JSON       +-- frontend (TS) --+
            |        +------------------> hardware counters           | <-- /api/* --> | api -> store -> views |
            |                                                         |                +--------------------+
            |  bench/experiment: one run = build, operate, measure    |
            |  sqt_bench (CLI) and sqt_server (HTTP) both call it     |--> results/*.json
            +---------------------------------------------------------+
```

## Backend

| Directory | Contents |
|---|---|
| `core/include/sqt/point.hpp` | integer grid geometry: points, cells, boxes |
| `core/include/sqt/skip_quadtree.hpp` | the baseline tree |
| `core/include/sqt/compact_quadtree.hpp`, `compact32_quadtree.hpp` | the compact variants (`compact`; `compact32`, `tower32`, `tombstone32`), see below |
| `core/include/sqt/tower32_quadtree.hpp` | what tower32 adds to compact32: `TowerOrder` (`relayout`, `bulk_build`), `WholeCellShortcut<D>` (Morton arrays, update overlay) |
| `core/include/sqt/tombstone32_quadtree.hpp` | what tombstone32 adds: `TombstoneState` (dead count, rebuild threshold and decision) |
| `core/include/sqt/tracer.hpp` | `NullTracer` (no-op) and `RecordingTracer` (event list) |
| `core/include/sqt/allocator.hpp` | where nodes go in memory: `malloc`, `arena`, `scatter` |
| `core/include/sqt/workload.hpp` | point distributions and query generators |
| `sim/` | trace-driven cache simulator |
| `hw/` | machine detection from sysfs, `perf_event_open` counters |
| `bench/experiment.*` | runs one experiment, simulated or on hardware; result-file format |
| `bench/dataset.*` | a user's point file: validation, the stored form, listing and storing uploads (no HTTP) |
| `bench/main.cpp` | `sqt_bench`, sweeps over n, distribution, allocator, operation |
| `bench/kd_compare.cpp`, `bench/pcl_octree.*` | the kd comparison (`--mode kd`, in 2D or 3D): tower32 against nanoflann and PCL's octree |
| `bench/mixed_workload.cpp`, `app_workload.cpp`, `walk_profile.cpp`, `query_profile.cpp` | `--mode mixed`, `app`, `walk` and `profile` |
| `bench/layout.hpp` | the what-if layouts (`--mode layout`), see "Trying a layout before building it" |
| `bench/tree_dump.hpp` | the node dump the server and the Quadtree and Memory tabs read |
| `server/main.cpp` | `sqt_server`, the API in `api.md` plus static files |

Two instantiations of the tree matter:

- `SkipQuadtree<2, RecordingTracer>` records an event for every node field touched. The simulator replays the
  events. Used for everything shown in the Quadtree tab and for simulated miss counts.
- `SkipQuadtree<2, NullTracer>` has no tracing code at all after inlining. Used for hardware counters and
  timing.

The `NullTracer` claim is an optimisation, not a language guarantee. The tracer is a template parameter so the
compiler can see that `NullTracer::touch` is empty, inline it and drop it together with the address arithmetic
in `rd`/`wr`. Checked once by compiling `contains()` with GCC 16.2.1 at `-O2` (the Release flags): the
`NullTracer` version had 95 instructions and no calls other than the stack-protector check; the
`RecordingTracer` version had 968 and called `operator new`, `memcpy` and `operator delete` from the vector.
Only `contains()` was inspected. A Debug build (`-O0`), another compiler or another version may keep the calls,
which is one more reason hardware numbers come only from Release builds. Re-check this after a compiler upgrade
or a change to `tracer.hpp`.

The allocator is chosen at run time through the `NodeAllocator` interface, because node placement is the main
thing a cache-aware variant changes:

- `malloc`: the system allocator. With glibc, 64-byte nodes end up 80 bytes apart at 16-byte alignment, so most
  straddle two cache lines.
- `arena`: 64-byte aligned slots handed out in address order, so memory order equals allocation order.
- `scatter`: the same slots handed out in random order, a model of a heavily fragmented heap.

Arena chunks opt out of transparent huge pages so TLB behaviour does not change with tree size.

## Frontend

React with TypeScript, built by Vite. Tailwind and shadcn/ui (`src/components/ui`, generated) provide the
interface, Zustand the shared state, React Three Fiber the 3D view, Recharts the line charts.

`src/api/client.ts` is the only file that calls the backend and holds the response types.
`src/state/store.ts` is a Zustand store with the current machine, tree, trace, simulation, selection and the
sidebar's form values. Its actions (`buildTree`, `run`, `simulate`, `selectOp`, `setStep`) make every
Quadtree-tab request. Components subscribe with selectors and re-render only when the part they read changes.

| Component | Shows |
|---|---|
| `features/explore/sidebar/` | the Quadtree tab's controls column: build, operations, cache model and inspection controls with their statistics |
| `features/explore/structure/` | Quadtree tab: one skip level at a time as a flat quadtree on a canvas, a strip of level pictures, the quadtree of the shown level as a node diagram or list (dropdown); misses as colour, the selected operation as the cells it reads, filled up to the Step slider, with the current step's cell outlined |
| `features/explore/structure3d/` | The earlier 3D view (one plane per skip level). Not mounted; kept for future 3D point-cloud work |
| `features/explore/tree3d/` | The 3D tree (the Octree tab, `#tree3`): a small octree from `POST /api/tree3`, its stored points, the cells of one skip level as boxes, and the cells and points one query reads in orange. `geometry.ts` makes the cells, edges and touched sets; it is tested. State in `state/tree3d.ts` |
| `features/explore/layout/` | The layout comparison (the Memory tab): the same tree and query as baseline and a compact variant, one above the other, one canvas cell per cache line with the nodes of the line as stripes, coloured by skip level or by tower, and the lines the query reads outlined in order (orange: missed the first cache level). `layoutView.ts` groups nodes into lines, finds towers and runs, and lists a query's lines; it is tested. State in `state/layoutCompare.ts` |
| `features/explore/memoryMap.ts` | the grid geometry (row width, zoom, pan) that the layout view uses; the older memory map and Address over time were removed (see `docs/decisions.md`, 2026-11-26) |
| `features/results/` | the Compare variants tab (`#results`): one page with the sweep form and the result-set and setting filters (from `features/curves/`) above one card whose dropdown picks the view (a metric against n, where the misses are by skip level, locate cost as the tree is updated, or the update-and-query workload). The same choices drive all of it |
| `features/kd/` | the "Compare with libraries" tab (`#kd`): a runner in three steps (Data: generated points, 2D or 3D, or one of "My data sets", which can be uploaded here; Trees: kd leaf size and PCL octree; Run: a name and the button; calls `POST /api/kd`, with `GET`/`POST /api/datasets` for the files; the combinations and the time estimate are in `compare/kdPlan.ts`) above the bar chart of the quadtree's time divided by nanoflann's. It reads every result file and ignores the Compare variants filters. For the chosen size, distribution, query mode and leaf size its one "result set" dropdown lists everything the result files hold (a set at one size, distribution, query mode and leaf size; files whose labels differ only in the seed are one set and their seeds are averaged), newest first, and draws the one picked. Sets are never mixed, because older ones may come from older code |
| `features/curves/` | the sweep form, the result-set and setting filters, and the line chart of a metric against n |
| `features/compare/` | the views the Compare variants dropdown offers besides the metric chart (the breakdown by skip level, locate misses as the tree is updated, the update-and-query workload from `--mode mixed`) and the parts of the kd tab (`KdPanel`, `KdRunner`). `compare.ts` and `kd.ts` build the tables and are tested; `useOneSize` holds the points, distribution and placement choices the one-size views share |
| `state/results.ts` | the result sets (saved files and this session's sweeps) shared by the sections of the Compare variants tab |

Two rules keep large traces fast:

- Events and nodes are never rendered as React elements. The two scatter views draw on a `<canvas>` in an
  effect; the 3D view fills one `LineSegments` and one `Points` buffer per skip level and recolours them in
  place when the simulation changes. The 3D canvas renders on demand, not every frame.
- Work over events or nodes is a pure function in a `.ts` file beside its component (`memoryMap.ts`, `structure/layout.ts`, `curves/metrics.ts`), memoised on its real inputs and covered by
  a Vitest test.

**Grid of cache lines** (the standalone memory map was removed on 2026-11-26; the layout view draws the same grid). The blocks that hold the tree are numbered in address order (gaps in the address space are
skipped) and placed on a grid of fixed width W blocks: block j is at column `j mod W`, row `j div W`. W is a power
of two chosen from the number of blocks and the panel's shape (`rowWidth`), and it does not change while zooming,
so zooming only scales the picture and nothing moves relative to anything else. An earlier version re-wrapped the
rows to fit the panel at every zoom step, which made the picture swim.

- Below one pixel per block, a square of t × t blocks shares one cell (t is a power of two, so cells stay between
  1 and 2 px) and the cell's colour is the **sum** of the misses in it. A sum shows where the cost is; an average
  would hide one hot block among many cold ones.
- From one pixel per block up there is one cell per block, and cells only grow as you zoom in, up to 32 px. The
  merged tiles are small enough to read as texture, so the cell size dropping back when a tile splits is not seen.
  The first version merged at 6 px and the resets were noticeable.
- Only the tiles on screen are drawn, so a large tree stays fast. Merged counts are recomputed only when t changes.
- W could be set to the number of cache sets, so that a column is a set and a hot column shows conflict misses;
  not done yet.

`src/lib/colors.ts` holds the chart, canvas and 3D colours; `src/index.css` maps the same palette onto the
shadcn theme variables.

In development Vite serves the frontend and proxies `/api` to the backend (`SQT_BACKEND` overrides the
address). In `make serve` the backend serves the built files itself.

## One algorithm, five layouts

The variants differ in layout, not in algorithm, and the code says so. `core/include/sqt/skip_algorithms.hpp` holds
the paper's algorithms once, as function templates over a *layout*: point location (`descend`, `locate_all`,
`leaf_of`), the box and ball queries, the paper's critical-square search, approximate nearest neighbour, and the
update helpers (`random_height`, `splice`, `unlink_leaf`, `drop_empty_levels`). A layout is a tree's `Mem` class,
its traced field access, checked by the concepts `SkipLayout` and `SkipUpdatableLayout`. Each tree file keeps its
node format, its `Mem`, `insert` / `erase`, its own build and relayout code and `check_invariants`, and forwards its
queries to `algo::`.

Where the variants differ, the shared code calls a hook, resolved at compile time:

| Hook | baseline | compact | compact32 | tower32 adds | tombstone32 adds |
|---|---|---|---|---|---|
| reference (`Ref`) | 8-byte pointer | 32-bit, tagged | 32-bit, tagged | nothing | nothing |
| `leaf_by_tag`, `kLeafTag` | no tag: a leaf is known from its head, a traced read | the tag bit, no read | the tag bit, no read | nothing | nothing |
| `peek` / `point` (look at a child) | the head, which holds the point | nothing for a tagged leaf; the point is read only where needed | as compact | nothing | nothing |
| `is_dead`, `kHasDead` | none | none | none | nothing | bit 30 of the reference (`kDead`), counted by `TombstoneState` |
| `kParentLinks`, walk visitor | parent field | parent field | no parent field: the search records its walk | nothing | nothing |
| `whole` (report a cell inside the region) | recursive walk | recursive walk | iterative branch-free walk | 2D untraced: `WholeCellShortcut` answers a big cell first | nothing |
| node placement | creation order | creation order | creation order | `TowerOrder`: `relayout()` / `bulk_build()` | as tower32 |
| erase | unlink | unlink | unlink | nothing | set the dead mark; rebuild past the threshold |

compact32, tower32 and tombstone32 are one class, `Compact32Impl<D, Tracer, RelayoutAfterBuild, Tombstone>`. What
tower32 adds lives in `tower32_quadtree.hpp` (`TowerOrder`, `WholeCellShortcut<D>`) and what tombstone32 adds in
`tombstone32_quadtree.hpp` (`TombstoneState`); `compact32_quadtree.hpp` includes both and keeps the node format, `Mem`,
`insert` / `erase` (with the visible `if constexpr (Tombstone)` branches), the invariant check and the three aliases.

The table at the top of `skip_algorithms.hpp` is the full version. Insert and erase stay in each tree because how a
tree finds a parent and what erase does (unlink, or set one bit in tombstone32) are real differences.

**The trace is pinned.** `tests/test_trace_fingerprint.cpp` hashes the traced access sequence (same address, same
64-byte line, offset in the line, node, size, level, access, operations and answers) of 228 cases: every variant, 2D
and 3D, uniform and clustered points, every operation. The golden file `tests/trace_fingerprints.txt` was recorded
before the algorithms were shared, so the refactor provably moved no traced access and every simulated result in
`results/` still describes this code. Re-record it (`sqt_trace_fingerprint_tests <file> --record`) only for a change
that is meant to alter what a tree reads, and record that change in `docs/decisions.md`.

## Adding a variant

A new tree (for example one with a van Emde Boas style layout) should be comparable without touching the
simulator or the views. There is no registry of variants yet: with one tree class it would be more machinery than
use, so each place that needs to pick a tree checks the name itself. When a second tree class exists and the number of
such places is known, a single registry may be worth adding.

0. Write the layout first: a `Mem` class that satisfies `algo::SkipLayout` (and `SkipUpdatableLayout` for updates),
   and forward the queries to `skip_algorithms.hpp` as the existing trees do. A new hook is added there, with a row in
   its table, only when the algorithm really needs the layout to answer a new question.
1. Put the tree in `core/include/sqt/` as a class template `<int D, class Tracer>` with the public operations of
   `SkipQuadtree`: `contains`, `insert`, `erase`, `approx_range`, `approx_nn`, `size`, `levels`, `node_count`,
   `for_each_node`, `check_invariants`, constructed as `Tree(NodeAllocator&, Tracer&, seed)`. It needs a nested
   `Node` type (its `sizeof` is the internal node size), and either `root(level)` with `raw_*` getters on `Node`
   (as the baseline) or a `depth0()` method (as `CompactSkipQuadtree`); `for_each_node` passes objects with
   `raw_id`, `raw_leaf` and `raw_level`. A tree with a separate leaf type says its size in `kLeafBytes`. It may
   manage its own memory, in which case `validate` should say which `--alloc` it accepts.
2. Report every memory access on those paths with `tracer.touch(address, bytes, node_id, level, access)` and
   bracket each operation with `tracer.begin(op)` / `tracer.end()`.
3. Give it a name and add a branch for it in each place that picks a tree by `RunConfig::variant`:
   `validate`, `run_simulated`, `run_hardware` and `run_breakdown` in `bench/experiment.cpp`. Each branch is one
   line, e.g. `if (cfg.variant == "name") return simulated<NewTree>(cfg, models);`; those functions are templates
   over the tree class template.
4. Add a copy of the loop in `main` of `tests/test_skip_quadtree.cpp` with the new template in place of
   `SkipQuadtree`, so it faces the same randomized checks against the brute-force set, and add the variant to
   `tests/test_trace_fingerprint.cpp` (then `--record` once, for the new cases only).
5. The Quadtree tab and `/api/build` accept `baseline`, `compact32` and `tower32` (the dump `tree_dump.hpp` reports every
   logical node with its own address and size, so several nodes may share a line); a new variant needs a branch in
   `build_session` in `server/main.cpp` and a line in the sidebar's tree choice. `compact` is not wired in.

`sqt_bench --variant NAME` and the sweeps' `variants` list select the tree. `sqt_bench --mode breakdown` shows where
one operation's misses come from (by skip level, by leaf or internal node, by field size) for any variant; use it to
see what a layout change moved.

### Trying a layout before building it

`bench/layout.hpp` answers "what would the misses be if the nodes sat in this order, at these sizes?" without
writing a tree for it. `experiment.cpp` copies the built tree into a `NodeTable` (id, level, leaf, parent, `down`,
children, address), `make_order` gives the order (`built`, `bfs`, `dfs`, `veb`, `tower-dfs`, `tower-veb`), `pack`
assigns addresses one after the other (each node at a multiple of its size, at most 64) with the chosen leaf and
internal node sizes, and `remap` rewrites the recorded
trace to those addresses before the simulator replays it. `sqt_bench --mode layout --layout LIST --node-size LIST`
runs it (`--node-size` is `N` or `LEAF/NODE`; read-only operations only). The tree is not changed, so it shows what a
layout could gain, not that a real tree reaches it: the access pattern is the baseline's. With `built` and 64/64 it
reproduces the baseline numbers, which is the check to run first. Tested in `tests/test_layout.cpp`.

### The compact variant

`variant: "compact"` is `CompactSkipQuadtree` (`core/include/sqt/compact_quadtree.hpp`): the same algorithm, with
32-bit references instead of pointers, a tag bit in each reference that says "leaf", 16-byte leaves (a point and two
links) and 64-byte internal nodes, each kind in its own pool. A search therefore knows a child is a leaf without
loading it. It manages its own memory, so `--alloc` has no effect and `validate` accepts `arena` only. `--mode layout` works on it (to try smaller
nodes or another order); the Quadtree tab does not. See `docs/findings.md` for what it measured.

### The compact32 and tower32 variants

`variant: "compact32"` is `Compact32SkipQuadtree` (`core/include/sqt/compact32_quadtree.hpp`): the compact tree with
the `parent` link and the stored `level` removed, so an internal node is 32 bytes (two per cache line) and a leaf is
the point alone (8 bytes). The skip level of a node is kept in side tables read only by the tracer and the invariant
check. Without `parent`, the two places that needed it find the answer another way: insert takes the copy of a new
cell one level down from the walk `locate_all` just made (`Walk`), and erase takes the parent of a cell left with one
child from the previous cell on the walk, descending from the root of the level only when the walk entered that level
at that cell.

`relayout()` re-places every node in tower order: level-0 nodes depth first, each directly followed by its copies on
the higher levels. It is untraced and changes only addresses. `variant: "tower32"` is `compact32` with `relayout()`
called once after the build (`kRelayoutAfterBuild`). A relayout is a rebuild, not an update: how quickly the layout
degrades under inserts and erases is measured in `docs/findings.md`. Placing a new cell next to its copy at
creation time was tried and changes nothing (see there).

### The tombstone32 variant

`variant: "tombstone32"` is `Tombstone32SkipQuadtree`, the same class as tower32 with the template flag `Tombstone` set
(`Compact32Impl<D, Tracer, true, true>`; with the flag off every dead-mark branch is a compile-time constant, so tower32
is unchanged). `erase` locates the level-0 leaf as before and, instead of unlinking anything, sets bit 30 of the leaf's
reference in its parent's child slot: one 4-byte write. Nothing else changes, so the cells, the copies of the point on the
higher levels and `nchild` stay as they were and `check_invariants` stays strict (it also checks that the dead marks are
only on level 0 and that their number is `dead_count()`). Reads see the mark for free because they already read that
slot: `contains`, `approx_nn`, `approx_range`, `approx_range_ball` and the critical-square search skip a dead leaf
reference without reading the leaf, and `count_all` / `report_all` count it with arithmetic (`live_leaf`). `insert` of a point whose dead leaf is still there
clears the mark (the point keeps the height it had). The whole-cell shortcut and its overlay of updates work unchanged: an erase
of an array point goes into the overlay's list of erased indices as before, and when the overlay overflows and the arrays are
dropped, the walk skips dead leaves. When the dead leaves exceed a fraction of the level-0 leaves
(`set_rebuild_threshold(frac, min_dead = 16)`, default 0.5, negative for never) the erase that crossed it ends with `rebuild()`
(untraced `bulk_build` of the live points, fresh heights). `size()` counts live points, `dead_count()` the dead leaves, `node_count()`
every node still stored. `relayout()` keeps the dead leaves and their marks. Costs: dead leaves are still walked (the tax of later
queries: more leaves per cell, more cells, bigger tree), and a rebuild costs about 220 ns per live point. `--tomb-dead` and the
`kd` / `mixed` rows are described in `docs/api.md`; the timing script is `scripts/run_tombstone.sh`.
