# Run on the PC: speed check of the shared algorithms, then tower32 and tombstone32 in their own files

Branch `experiment/shared-algorithms`. Written 2026-12-01 for a session on the PC (`khang-tran-pc`), where timings are
not disturbed by the laptop's desktop. It can be followed by hand or given to Claude Code as is ("follow
docs/superpowers/plans/2026-12-01-split-compact32.md"). Read `AGENTS.md` first; its rules apply. Nothing here touches
`results/`.

Context: the branch moved the paper's algorithms into `backend/core/include/sqt/skip_algorithms.hpp` (plan
`2026-12-01-shared-algorithms.md`, decisions 2026-12-01, `docs/architecture.md` "One algorithm, five layouts"). A
trace fingerprint test (`backend/tests/test_trace_fingerprint.cpp`, golden file `backend/tests/trace_fingerprints.txt`,
228 cases) proves no traced memory access moved.

## Part 1: speed check of the branch as it is (do this first)

The sandbox comparison was within -3.1 to +3.5 percent but noisy. Two rows to look at closely: **baseline range**
(+3.5 and +4.4 percent in two sandbox runs) and **nearest neighbour L1 misses** of the compact trees (tower32 46.2 to
50.5 on the hardware while the traced accesses are identical; time did not rise).

1. Prepare: `sudo cpupower frequency-set -g performance`; close other programs; `cat
   /proc/sys/kernel/perf_event_paranoid` must be 2 or lower.
2. `git fetch && git checkout experiment/shared-algorithms`
3. `make test` (all 8 ctest tests, including `trace_fingerprint`, and the frontend checks pass).
4. `scripts/compare_speed.sh main 5 2 > /tmp/speed-part1.txt` (about 20 minutes; builds `main` in a temporary
   worktree, alternates old and new five times, pinned to CPU 2). Keep the output.
5. Read it:
   - Every row within about +-3 percent: the refactor costs nothing. Go on.
   - A row slower by more than 3 percent in the median **and** in most rounds: find the cause before Part 2. Use
     callgrind on old and new (`valgrind --tool=callgrind build/sqt_bench --mode hw --n 30000 --variant V --op OP
     --alloc arena --queries 20000 --repeats 1 --pin -1 --out ''`, then `callgrind_annotate`) and look for a shared
     helper in `skip_algorithms.hpp` that is no longer inlined; that was the cause of the erase slowdown in the
     sandbox (fixed with `SQT_HOT_INLINE` on `leaf_of`). Mark only small hot helpers.
6. Write the result into the 2026-12-01 decisions entry ("Speed", replace the sandbox sentence with the PC numbers
   and the command) and commit.

## Part 2: tower32 and tombstone32 in their own files

**Why.** `compact32`, `tower32` and `tombstone32` are one class, `Compact32Impl<D, Tracer, RelayoutAfterBuild,
Tombstone>` in `compact32_quadtree.hpp` (1,126 lines), so a reader cannot see what tower32 and tombstone32 add. The
owner wants one file per variant idea.

**What goes where** (line counts approximate):

| Part | Variant | Now in compact32_quadtree.hpp | New home |
|---|---|---|---|
| node format, `Mem`, walk, insert/erase, query forwarders, `check_invariants` | compact32 (all three) | ~600 lines | stays |
| `relayout()`, `bulk_build()` (tower order) | tower32 | ~200 lines | `tower32_quadtree.hpp`: `struct TowerOrder` |
| Morton arrays, update overlay, `report_all` from the arrays (`kScan`, `scan_*`, `dead_`, `add_*`, `note_insert`, `note_erase`, `drop_scan`, `check_overlay`, `morton`) | tower32 (arrays made by `bulk_build` / `rebuild`) | ~160 lines | `tower32_quadtree.hpp`: `class WholeCellShortcut<D>` |
| dead count, rebuild threshold, `maybe_rebuild` decision, `dead_count`, `auto_rebuilds`, `set_rebuild_threshold` | tombstone32 | ~70 lines | `tombstone32_quadtree.hpp`: `class Tombstone` |

**Design (decided 2026-12-01).** Components, not out-of-line member definitions:
- `tower32_quadtree.hpp` and `tombstone32_quadtree.hpp` come before the class: `compact32_quadtree.hpp` includes them
  at the top and uses their parts. Each new file starts with a short comment: what the variant changes, why, and the
  findings section that measured it ("Compact32 and tower32", "Reporting a whole cell as one run of the Morton
  order", "The tombstone variant").
- `TowerOrder` holds `relayout(Tree&)` and `bulk_build(Tree&, const std::vector<Point<D>>&)` as static function
  templates; `Compact32Impl` declares it a friend (it writes the tree's pools) and its public `relayout()` /
  `bulk_build()` forward to it.
- `WholeCellShortcut<D>` owns the arrays and the overlay and offers what the tree calls today: build from the sorted
  points, `note_insert`, `note_erase`, `drop`, and `try_report(cell corner, k, tree size, count, out)` returning
  whether it answered. The tree holds it only where `kScan` is true (2D and `NullTracer`), for example
  `[[no_unique_address]] std::conditional_t<kScan, WholeCellShortcut<D>, Empty> shortcut_;`, and calls it from the
  `whole()` hook and `insert` / `erase`. Keep `set_shortcut` / `set_overlay` working (same switch).
- `Tombstone` owns `ndead_`, the threshold, `min_dead_`, `auto_rebuilds_` and `bool should_rebuild(size)`. The tree
  holds it only when `Tombstone` is true (same `conditional_t` pattern). `insert` and `erase` keep their visible
  `if constexpr (Tombstone)` branches (the one-bit erase and the revive stay readable in `compact32_quadtree.hpp`);
  they call into the component for the counting and the decision. The dead-mark bit itself (`kDead`, `is_dead`,
  `live_leaf`) is part of the reference encoding and stays with `Ref` in `compact32_quadtree.hpp`.
- The three aliases stay at the bottom of `compact32_quadtree.hpp`, each with one line naming the file that holds
  what it adds. Nothing that bench, server or tests call changes name or signature.

**Constraints.**
- `trace_fingerprint` must print "all 228 trace fingerprints match". Never run it with `--record`: a mismatch means
  the change moved a traced access; fix the change.
- No behaviour or layout change; no virtual functions, no `std::function`, no new allocation on query or update paths.
- `docs/architecture.md`: split the "compact32, tower32, tombstone32" column of the hook table into what each adds,
  and list the two new files in the backend table; `AGENTS.md` "Variants so far" names the new files; a decisions
  entry for the split (what, why, the alternative of out-of-line member definitions and why not).

**Steps** (one commit at the end, or one per component):
1. `make build`; note `wc -l backend/core/include/sqt/*.hpp`.
2. Move `Tombstone` first (smallest). Build `sqt_trace_fingerprint_tests` and `sqt_tests`, run
   `build/sqt_trace_fingerprint_tests backend/tests/trace_fingerprints.txt` after each move.
3. Move `WholeCellShortcut<D>`. The fingerprints do not cover it (it is untraced), so also check it by behaviour:
   `(ulimit -v 8000000; build/sqt_bench --mode kd --n 100000 --dist clustered --pcl off --shortcut on --queries 5000
   --repeats 1 --out '')` and the same with `--shortcut off`; box side 0.1 must keep its large gap (sandbox before the
   split: 3,970 ns on against 13,107 ns off) and `mismatch 0/50` on every row.
4. Move `TowerOrder`.
5. `make test`, `make fmt`, then `scripts/compare_speed.sh main 5 2` again; every row within about +-3 percent of
   Part 1's new column. Add the numbers to the decisions entry.
6. Docs as listed above; `make check-docs`.

**Done when** the three files read as "compact32 layout", "what tower32 adds", "what tombstone32 adds"; all tests
and fingerprints pass; the speed table is in the decisions entry. Then decide whether to merge the branch into
`main` (and remember `make build` and a restart of `make serve` after switching).
