# One algorithm, five layouts: shared search code for the tree variants

Branch `experiment/shared-algorithms`. Goal (the owner's words): make it clear from the code structure that the
algorithm does not change much between the tree variants; only the layout changes, and that is what improves
performance.

## Design (chosen 2026-12-01)

- **A: free functions over a layout.** A new header `backend/core/include/sqt/skip_algorithms.hpp` holds the paper's
  algorithms once, as function templates over a *layout* (a tree's `Mem` class): `descend`, `locate_all`, `leaf_of`,
  `approx_range` + `range_visit` + `report_all`, `approx_range_ball` + `ball_visit`, the critical-square search,
  `approx_nn`, `random_height`, `splice` / the unlink loop.
- A C++20 `concept` names what a layout must provide (handle type, nil, `child`, `down`, `head`, `known`, ...) and the
  hooks where variants differ:
  - `leaf_by_tag(ref)`: the compact trees know a leaf from the reference's tag bit without loading it; the baseline
    returns false and learns it from the head it reads;
  - `on_visit` / walk recording: compact32-family records the search path because it has no `parent` field;
  - dead leaves: tombstone32 skips references with the dead mark;
  - whole cell: tower32 may answer a whole cell from its Morton-order arrays (the shortcut).
- Each tree file keeps its node format, its `Mem`, its constructor, `relayout` / `bulk_build`, `check_invariants`,
  and short public wrappers that call the shared algorithms. Reading a tree file then shows what that layout changes.
- Pure geometry repeated in the trees (clipping a box to the grid, the box of a quadrant, ball margins) moves to
  `point.hpp`.
- **Updates: shared helpers only.** `insert` / `erase` stay in each tree (parent pointers vs a recorded walk vs the
  tombstone's one-bit erase are real algorithmic differences and must stay visible); `random_height`, `splice` and the
  top-down unlink loop are shared.

## Hard constraints

1. **The trace must not change.** Simulated results depend on the exact sequence of traced memory accesses. Every
   phase must leave the trace fingerprints of phase 0 identical, for every variant, operation and dimension.
2. **No behaviour change**: answers, result-file formats, CLI, API, node sizes, layouts.
3. **No speed loss** in the `NullTracer` Release build: templates only, no virtual calls, no `std::function` on hot
   paths. A before/after hardware comparison on the PC closes the experiment (phase 6).
4. AGENTS.md rules apply (D generic, `Mem` the only path to node fields, tests extended, docs in the same change).

## Phases (one commit each, on this branch)

0. **Trace fingerprint test**, recorded from the code before any refactor: for each variant (baseline, compact,
   compact32, tower32, tombstone32), D = 2 and 3, and each operation (locate, insert, erase, range, range_ball,
   range_critical, nn), a fixed-seed workload on the `arena` allocator is traced and hashed; the hashes are stored in
   `backend/tests/` and the test fails on any difference.
1. Geometry helpers in `point.hpp`.
2. Search core: `descend`, `locate_all`, `leaf_of` (leaf tag and walk hooks), the layout concept.
3. Queries: box, ball, critical-square search, nearest neighbour (dead-leaf and whole-cell hooks).
4. Update helpers: `random_height`, `splice`, the unlink loop.
5. Docs: `docs/architecture.md` "One algorithm, five layouts" (a table of hooks per variant), "Adding a variant"
   updated, `docs/decisions.md` entry, AGENTS.md if a rule changes.
6. Hardware check script (`scripts/`), run by the owner on the PC: counters and time per operation before and after.

Every phase: `ctest` all green (including the fingerprints), clang-format clean.

## Status 2026-12-01

Phases 0 to 6 are done on the branch (commits 3e865d3, 1b10035, 0e4badf and the docs commit). Left for the owner:
run `scripts/compare_speed.sh main 5 2` on the PC (quiet machine, `performance` governor) and decide whether to merge.
