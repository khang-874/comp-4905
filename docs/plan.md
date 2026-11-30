# Plan for the rest of the term

Draft of 2026-11-20 to iterate on. **Status 2026-11-22:** steps 0 to 3 are run and written up (findings: "Updates: which half is slow", "Separating the whole-cell shortcut", "A real point set: GeoNames"); step 4's code is in, its drawing is not yet checked in a browser. Extra builds since: the tombstone variant, the NYC taxi set and the shortcut-rule fix that its window result exposed (findings: "Why the taxi windows did not win"). Step 5 is done except the final report, whose draft is `docs/report-draft.md` (simulated sweeps on five distributions, 3D in bench, sweeps and a tree view, hardware counters on 2026-11-23: findings "Step 5, hardware"). Open items are in `docs/handoff-2026-11-22.md`. The report's "Plan for the rest of the term" and `docs/open-questions.md` hold the
older list; this file replaces the order. Findings stay in `docs/findings.md`.

## 0. Run the long jobs on the PC server

**Why.** The PC has a stronger CPU, so a run does not compete with the laptop's other programs (the laptop's noise is
the main reason the times are the least stable numbers), and a run survives closing the laptop or losing the network.
It is also the second machine the report's Limitations ask for.

**How.**
- Build with `make build` on the PC (Release, no `-march=native`, as everywhere). Run the CLI (`sqt_bench`) inside
  `tmux` or `systemd-run --user`, not through the web page, so a browser disconnect cannot stop it.
- Commit the new `results/*.json` on the PC and pull them on the laptop. A file records its host, so nothing is lost.
- To use the web interface from the laptop: `ssh -L 8080:localhost:8080 pc`, then `make serve` on the PC.
- Hardware counters need `perf_event_open`: check `/proc/sys/kernel/perf_event_paranoid` on the PC. Pin to one core
  (`--pin`) and keep the governor on `performance`. A counter that cannot be read stays "n/a".

**Rules.** Results from two machines are never averaged into one set; the PC's runs get their own labels. Say which
machine each figure comes from in the report.

**Done when** one existing result (for example the kd comparison at 100,000 points, uniform) is reproduced on the PC
within the noise of the laptop's, and a run continues with the laptop closed.

## 1. Why updates are slower, and whether lazy deletion helps

**Question.** The kd-tree updates 1.5 to 2.5 times faster on every distribution. Suspect: nanoflann marks an erased
point as removed and never touches the tree, and inserts into a small tree of a forest. Would marking a deleted leaf
instead of unlinking it save us as much?

**Steps.**
1. *Split the measurement.* The update row times erase + insert pairs together. Time erases and inserts separately for
   both trees, so we know which half is slow (the suspicion is the erase).
2. *Bound the gain.* Time a "locate only" pass over the same victims. Whatever an erase costs above a locate is the
   most any cheaper erase can save.
3. *Find where the rest goes.* `perf` on the update loop; separate the sorted-points overlay (it keeps sorted arrays
   up to n/64 updates) by running with and without it.
4. *Prototype the tombstone only if the bound is large.* Mark the leaf dead (a bit set outside the 8-byte leaf, since
   a leaf is just a point), skip dead leaves in every query, and rebuild with `bulk_build` when too many are dead.
   Needs a relaxed `check_invariants`, a brute-force test with erase/insert mixes, and the same counters.

**Cost to watch.** kd's lazy erase made its nearest neighbour 6.3 times slower after the updates (ours 1.5 times). A
tombstone buys erase speed by taxing every later query, so the result is a trade-off curve against updates per query,
as with the rebuild policy, not one number.

**Done when** the erase/insert split and the bound are in `docs/findings.md`, and either a tombstone variant is
measured with the full tooling or the bound shows it cannot pay.

## 2. Separate the shortcut from the cache effect (carried over)

Add a switch that turns off the whole-cell shortcut, then run the kd comparison with it on, with it off, and the
kd-tree, with the L1 and last-level counters. Settles whether the large-range-query win is the shortcut (a trick a
kd-tree could copy) or the layout. Small; best run on the PC.

## 3. A real application where each tree is at home

**kd-tree's home.** Nearest-neighbour and radius search over a real point set, for example DBSCAN clustering or a
nearest-neighbour join on a public set of 2D geographic points (taxi pickups, places from OpenStreetMap/GeoNames).
Expect the kd-tree to win; this keeps the comparison honest.
**Ours.** Map-window (viewport) range queries and heat-map counts over the same points, where a query returns
hundreds to thousands of points, plus points moving (erase + insert). Expect the quadtree to win.
LiDAR scan matching (nearest neighbour in 3D) is the classic kd-tree use but needs 3D in bench; leave for step 5.

**Update 2026-11-29.** The Compare with libraries tab can now run the kd comparison on an uploaded 2D CSV file
(`docs/datasets.md`, "Your own file"; decisions, 2026-11-29). 2026-11-30: the comparison also runs in 3D (generated points
or a 3-column file), see decisions of that date; the first 3D numbers are not collected yet.

**Needed.** Load a real set through the existing CSV option (`--csv`); a workload file for each application; the
same `--mode kd` style comparison with counts of queries stated. The kd-tree stays nanoflann as shipped.

**Done when** one real set has both workloads run on both trees, with results and a short section in findings.

## 4. Showing the tower layout

**Goal.** A picture of tower32 in which the nodes of one cell, from every skip level, sit in one contiguous block, and
a query's path shows how few cache lines it touches (against the baseline's scattered ones).

**Facts.** The Explore tab shows the baseline only: `/api/build` rejects other variants because the tree dump, trace
and views are written against the baseline node. So the work is:
1. A dump for compact32/tower32 (nodes with address, size, skip level, cell) through `for_each_node`.
2. A memory view: addresses on one axis, cache lines as cells, coloured by skip level; towers appear as runs of equal
   colour; hover shows the cell. Baseline next to it for contrast.
3. Overlay a query: the lines it reads, in order, with hit/miss under the machine model.

Pure computation (grouping addresses into lines, run lengths) goes in a `.ts` module with a Vitest test, as the
rules require; events stay out of React elements.

**Done when** the same query on baseline and tower32 can be shown side by side with the line counts matching the
simulator's.

## 5. Later

Miss sweeps on the five new distributions; 3D in bench, server and frontend; per-change attribution (smaller
references, smaller nodes, tower order) and the L1 gap at n = 100,000; real-hardware counters for the real-data runs;
final report.

## Suggested order

0, then 1 and 2 together on the PC (1 gives the most to explain), then 3 (its result decides what 4 should
emphasise), then 4, then 5. Step 4 is the largest build; it can move earlier if it is needed for a presentation.

## Open points for the supervisor

- ~~Is the kd-tree acceptable as shipped (nanoflann) for the real-application comparison?~~ Yes (decisions, 2026-11-22).
- Which real data set and application does he have in mind?
- Is a tombstone variant wanted as a new tree variant, or is the analysis alone enough?
