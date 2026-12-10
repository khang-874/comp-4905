# Paper figure presets, Part 1: Compare with libraries — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Compare with libraries tab, one "Paper figure" choice reruns the experiment of a paper figure with the
paper's exact settings, and the chart then shows it arranged like the figure, with tick boxes for queries, point counts
and distributions.

**Architecture:** All in the frontend; `/api/kd` already takes every setting needed. `kd.ts` (pure functions, Vitest)
moves from "one entry of a set" to "a view over a set": several sizes and distributions, a metric (time or a hardware
counter), a mean or median over seeds, quadtree runs with the shortcut off as their own series, and a PCL-depth view.
`paperPresets.ts` holds one plain object per figure (run plan + view). `KdRunner` gets a figure picker and a shortcut
row; `KdPanel` draws the view.

**Tech Stack:** React 19, TypeScript strict, Zustand, Recharts via shadcn chart, Vitest, Playwright (`make e2e`).

**Spec:** `docs/superpowers/specs/2026-12-10-paper-figure-presets-design.md` (Part 1 and "How a preset behaves",
"Tick boxes"). Read it first.

## Global Constraints

- Rules of `AGENTS.md` apply, in particular "Conventions": computation lives in plain `.ts` next to the component with a
  Vitest test; colours only from `frontend/src/lib/colors.ts`; components read stores with narrow selectors; do not
  hand-edit `components/ui`; do not commit unless the task says so; do not touch `results/`.
- No backend change in this plan. `docs/api.md` already documents `shortcut`, `pcl_depth` and the kd rows' counter fields
  `L1d-load-misses`, `LLC-load-misses` (null when unreadable).
- A counter that could not be read is shown as "n/a", never 0.
- Preset runs stay in the page (no `save`), named `paper <runLabel>`; the runner appends ` seed <k>` per request as today.
- The "Paper settings (quick)" button of the kd runner goes away. `PAPER_SWEEP_QUICK` stays (Part 2 replaces it).
- After every task: `cd frontend && npm run check` (types, lint, Vitest) passes.

## Review Focus

1. **Old result files** without `kd.shortcut` or `kd.pcl_depth` (before 2026-11-20 / 11-24): treated as shortcut on and
   depth 0, and still drawn exactly as before. Test in Task 1.
2. **Counters unreadable** (`"L1d-load-misses": null`, the normal case on a machine with `perf_event_paranoid` > 2): the
   counter metrics show no bar and "n/a", not 0 and not a crash. Test in Task 2.
3. **A view that does not fit the set** (a preset's view applied to a set that lacks a size, a distribution or a query,
   e.g. a user's own set, or a run that failed halfway): falls back to what the set has instead of an empty chart. Test in
   Task 1 (`kdFitView`).
4. **Shortcut off and on in one set** must never be averaged into one quadtree bar. Test in Task 2.
5. **A run stopped halfway** (server error after k of N requests): the finished runs are shown with the preset's view.
   Covered by Task 5's wiring (`onShow` is called after each finished request, as `onRan` is today).

## Settings pinned from the result files

Query ids are `group|what` exactly as the kd rows write them.

| id | figure | runLabel | plan | view |
|---|---|---|---|---|
| `kdratio` | fig:kdratio | `kdratio` | n 1,000,000; uniform, clustered; modes data; seeds 1, 2; leaf 20; pcl off; shortcuts on | queries `box\|box side 0.01, aspect 1`, `box\|box side 0.1, aspect 1`, `box\|box side 0.1, aspect 100` (the "thin box": its ratios 0.92 / 0.31 match the docstring); ns 1e6; both dists; time; mean |
| `shortcut` | fig:shortcut | `shortcut` | n 100,000 and 1,000,000; uniform, clustered; data; seeds 1, 2; leaf 20; pcl off (the figure has no PCL; PCL at 1M clustered costs 6× the time); shortcuts off and on | `box\|box side 0.1, aspect 1`; both ns; both dists; time; mean |
| `pcl-time` | fig:pcl (a, b) | `pcl` | n 1,000,000; uniform, clustered; data; seeds 1, 2; leaf 20; pcl on, depth 0 (auto); shortcuts on | `locate\|find a stored point`, `nn\|nearest neighbour`, `box\|box side 0.01, aspect 1`, `box\|box side 0.1, aspect 1`, `ball\|ball diameter 0.01`; ns 1e6; both dists; time; mean |
| `pcl-l1` | fig:pcl (c) | `pcl` | same as `pcl-time` | `locate\|find a stored point`, `box\|box side 0.01, aspect 1`, `box\|box side 0.1, aspect 1`; ns 1e6; both dists; metric l1; mean |
| `pcl-llc` | fig:pcl (d) | `pcl` | same | as `pcl-l1`, metric llc |
| `updates-pair` | fig:updates (b) | `pcl` | same | `update\|erase + insert pairs (n pairs)`; ns 1e6; both dists; time; mean |
| `updates-split` | fig:updates (a) | `updates` | n 100,000 and 1,000,000; uniform; data; seeds 1, 2, 3; leaf 20; pcl off; shortcuts on (overlay is on by default, as in `run_step1.sh --overlay on`) | `update split\|erase`, `update split\|insert`; both ns; uniform; time; **median** |
| `pcldepth` | fig:pcldepth | `pcldepth` | n 1,000,000; clustered; data; seed 1; leaf 20; pcl on, depths 8, 10, 12, 14; shortcuts on | layout depth; `locate\|find a stored point`, `box\|box side 0.1, aspect 1`; ns 1e6; clustered; time; mean |
| `machines` | tab:machines (this machine's column) | `machines` | n 1,000,000; uniform; data; seeds 1, 2; leaf 20; pcl off; shortcuts on (files `kd1m 20 data seed *`, `cmp new *`) | `locate\|find a stored point`, `nn\|nearest neighbour`, `box\|box side 0.01, aspect 1`, `box\|box side 0.1, aspect 1`, `ball\|ball diameter 0.1`; ns 1e6; uniform; time; mean; ratios table shown |

The paper's table says "ball of radius 0.1"; the rows say "ball diameter 0.1". Task 4's implementer checks
`docs/findings.md`, "The comparison at 1,000,000 points", for which row the table used, and writes the answer in the
preset's comment.

---

### Task 1: Entries keyed by shortcut and PCL depth; the view type and its fitting

**Files:**
- Modify: `frontend/src/features/compare/kd.ts` (`keyOf`, `KdEntry`, `kdEntries`; remove `KD_DIMS`, `KdDim`, `KdPick`,
  `kdResolve`, `kdKeyOfDoc` once their callers move in Tasks 3 and 5 — in this task keep them compiling)
- Test: `frontend/src/features/compare/kd.test.ts`

**Interfaces:**
- Produces (in `kd.ts`):
  ```ts
  export type KdMetric = "time" | "l1" | "llc";
  export interface KdView {
    ns: number[]; dists: string[]; queryMode: string; leaf: number;
    depth?: number;          // PCL depth for the bars layout, when the set has several
    queries: string[];       // ticked query ids "group|what"
    metric: KdMetric; layout: "bars" | "depth"; aggregate: "mean" | "median"; ratios?: boolean;
  }
  export interface KdSetOptions { ns: number[]; dists: string[]; queryModes: string[]; leaves: number[]; depths: number[];
    queries: { id: string; group: string; label: string }[] }
  export const shortcutOf: (r: Run) => boolean;   // run.kd.shortcut ?? true
  export const depthOf: (r: Run) => number;       // run.kd.pcl_depth ?? 0
  export function kdSetOptions(sources: Source[], set: string): KdSetOptions;
  export function kdDefaultView(o: KdSetOptions): KdView; // first n, first dist, first query mode, first leaf, all queries, time, bars, mean
  export function kdFitView(o: KdSetOptions, want: Partial<KdView>): KdView; // keep only values the set has; empty lists fall back to the default's
  ```
  `KdEntry` gains `shortcut: boolean` and `depth: number`, both part of `key`.

- [ ] **Step 1: Write failing tests** in `kd.test.ts`, using the file's `kdRun`/`source` helpers (extend `kdRun` to take
  an optional `kd` patch):
  - `"two runs that differ only in the shortcut are two entries of one set"`: same label, `shortcut: true` and `false` →
    `kdEntries` returns 2 entries, `kdSets` returns 1 set with both.
  - `"an old file without shortcut or pcl_depth reads as shortcut on, depth 0"`: `shortcutOf` → `true`, `depthOf` → `0`.
  - `"kdSetOptions lists sizes ascending, distributions, query modes, leaves, depths and the queries in group order"`:
    set with n 1000 and 100, dists uniform and clustered, rows of groups `box` and `locate` → `ns` `[100, 1000]`, `queries`
    ids start with `locate|`, labels go through `sizeLabel` (`"box side 0.1, aspect 1"` → `"box 10% × 10% · area 1%"`).
  - `"kdFitView drops values the set lacks and falls back when nothing is left"`: want `ns: [5]`, `dists: ["zipf",
    "uniform"]`, `queries: ["nope|x"]` → `ns` = `[smallest n]`, `dists` = `["uniform"]`, `queries` = all ids.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/features/compare/kd.test.ts` — expect the new tests to FAIL
  (missing exports).
- [ ] **Step 3: Implement** the interface above in `kd.ts`. `queries` of `kdSetOptions` are the distinct
  `group|what` of the set's kd rows, ordered by `KD_GROUPS` then first appearance; the label of `after updates` is
  `"nearest neighbour after updates"` as in `kdCompare`.
- [ ] **Step 4: Run** `npm run check` — PASS (old tests included).
- [ ] **Step 5: Commit** `git commit -m "kd view: entries keyed by shortcut and PCL depth; set options and view fitting"`

### Task 2: The bars and the depth series of a view

**Files:**
- Modify: `frontend/src/features/compare/kd.ts` (add `kdBars`, `kdDepthSeries`; `kdCompare` stays only if a caller
  remains after Task 3, else remove it and port its tests)
- Modify: `frontend/src/api/client.ts` (`KdRow` gains `"L1d-load-misses"?: number | null; "LLC-load-misses"?: number | null;`)
- Test: `frontend/src/features/compare/kd.test.ts`

**Interfaces:**
- Consumes: Task 1's `KdView`, `shortcutOf`, `depthOf`.
- Produces:
  ```ts
  export interface KdBar { id: string; query: string; group: string; label: string; n: number; dist: string;
    sqt?: number; sqtOff?: number; tomb?: number; kd?: number; pcl?: number;
    ratio?: number;      // sqt / kd (sqtOff / kd when there is no sqt)
    results?: number; queries?: number; runs: number }
  export function kdBars(sources: Source[], set: string, view: KdView): KdBar[];
  export interface KdDepthLine { query: string; label: string; points: { depth: number; pcl: number }[]; sqt?: number; kd?: number }
  export function kdDepthSeries(sources: Source[], set: string, view: KdView): KdDepthLine[]; // view.ns[0], view.dists[0]
  ```
  Rule (from the spec, "One preset = several requests"): `sqt` comes from runs with the shortcut on, `sqtOff` from runs
  with it off; `kd`, `pcl`, `tomb` from all matching runs. Rows are picked per run as `kdCompare` does today (`wanted`,
  first row per `group|what` per structure). The value is `ns_per_op` for `time`, the row's `L1d-load-misses` for `l1`,
  `LLC-load-misses` for `llc`; null or absent is skipped (never 0). Values are combined across runs by the view's
  `aggregate`. A bar is kept when any structure has a value. Order: query (as `kdSetOptions`), then n ascending, then
  dist in `view.dists` order. With `layout: "bars"` and several depths in the set, only runs at `view.depth` count.

- [ ] **Step 1: Write failing tests:**
  - `"kdBars gives one bar per ticked query, size and distribution, in that order"`: 2 queries × ns [100, 1000] × dists
    [clustered, uniform] → 8 bars; first is `(query 1, 100, clustered)`.
  - `"shortcut off and on are separate series, never averaged"`: runs with sqt 10 (on) and 40 (off), kd 20 in both →
    `sqt` 10, `sqtOff` 40, `kd` 20, `ratio` 0.5.
  - `"median across seeds when asked"`: three seeds with sqt 1, 2, 9 → median 2, mean 4.
  - `"counter metrics read the row's counter and skip nulls"`: `l1` with sqt row `"L1d-load-misses": 33`, kd row null →
    `sqt` 33, `kd` undefined, bar kept, `ratio` undefined.
  - `"unticked queries are not drawn"`.
  - `"kdDepthSeries gives PCL against depth with the quadtree from the same runs"`: depths 10 and 8 → points sorted
    `[8, 10]`; `sqt` the mean over those runs.
- [ ] **Step 2: Run** the file's tests — FAIL.
- [ ] **Step 3: Implement** `kdBars` and `kdDepthSeries` (one shared helper that collects values by
  `(query, n, dist, side)` and combines them; median of an even count is the mean of the two middle values).
- [ ] **Step 4: Run** `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "kd view: bars over several sizes and distributions, counters, median, depth series"`

### Task 3: The panel draws the view: tick boxes, metric, ratios, depth chart

**Files:**
- Modify: `frontend/src/features/compare/KdPanel.tsx`
- Create: `frontend/src/features/compare/KdDepthChart.tsx` (the depth layout: one small line chart per query, PCL
  against depth with the quadtree as a dashed reference line, log y axis; colours `SERIES[3]` for PCL, `SERIES[0]` for
  the quadtree, as in the bars)
- Modify: `frontend/src/features/compare/kd.ts` (remove `kdResolve`, `KD_DIMS`, `KdPick`, `kdCompare` if now unused;
  port their remaining tests)

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces: `KdPanel` keeps `export function KdPanel({ sources }: { sources: Source[] })`; internally it holds
  `set: string | undefined` and `view: Partial<KdView>`, and draws `kdFitView(kdSetOptions(sources, set), view)`.
  It passes to `KdRunner` a callback `onShow(set: string, view: Partial<KdView>): void` that sets both (Task 5 wires it).
- Structures add `{ key: "sqtOff", label: "skip quadtree, shortcut off", color: SERIES[4] }` after `sqt` (`SERIES` has
  eight colours; index 4 is free in this tab).

- [ ] **Step 1: Controls.** Under the result-set dropdown: rows of `Chips` (from `@/components/Chips`) for **Queries**
  (`text` = label), **Points** (`fmtN`), **Distributions**; `Choice` dropdowns for query place (`show("queryMode")` text
  as today), kd leaf size, PCL depth (only when the set has more than one depth and layout is bars); a `Choice` **Show**
  with `time per operation` / `L1 misses per operation` / `last-level misses per operation`; and **Layout** `bars` /
  `against PCL depth` (only when the set has more than one depth). Unticking the last chip of a row is refused (keep at
  least one).
- [ ] **Step 2: Bars.** Replace `kdCompare` with `kdBars`. Category axis label: the query label on the first line, and
  on the second `fmtN(n) · dist` when more than one size or distribution is ticked, else the count label as today. Height
  formula as today with `bars.length`. Axis tick formatter: `fmtNs` for time, `fmt` for counters; the note above the chart
  says which. Tooltip: "n/a" for a structure whose counter is missing in a bar that has others.
- [ ] **Step 3: Ratios.** Under the legend, when `view.ratios` is set or a "ratios" toggle is pressed: a small table
  (a plain `<table>` with the theme's classes; `StatTable` is two columns only) with query, points,
  distribution and the quadtree / kd-tree ratio to two decimals ("above 1: the kd-tree is faster").
- [ ] **Step 4: Depth layout** in `KdDepthChart.tsx` from `kdDepthSeries`.
- [ ] **Step 5: Check by eye.** `make build` is not needed (no backend change). With `make serve` and `make web`
  running (the owner's terminals), open the tab on the existing result files: the set `rerun step2 kd shortcut-on data`
  ticked to 1,000,000, uniform + clustered, the three box queries, must show bars like `paper/figures/kdratio.pdf`
  (quadtree about 4.0 µs vs kd 3.4 µs at box 0.01 uniform). Take a screenshot into `frontend/test-results/`.
- [ ] **Step 6: Run** `npm run check` — PASS.
- [ ] **Step 7: Commit** `git commit -m "kd tab: tick boxes for queries, sizes and distributions; counters, ratios, PCL depth view"`

### Task 4: The figure presets

**Files:**
- Modify: `frontend/src/features/compare/paperPresets.ts` (remove `PAPER_KD_QUICK`; keep `PAPER_SWEEP_QUICK`, `offered`)
- Modify: `frontend/src/features/compare/kdPlan.ts` (`PlanInput.shortcuts: boolean[]`; `PlanRun.shortcut: boolean`;
  `planRuns` loops over it innermost; every existing caller passes `[true]`)
- Test: `frontend/src/features/compare/paperPresets.test.ts`, `frontend/src/features/compare/kdPlan.test.ts`

**Interfaces:**
- Consumes: `KdView` (Task 1), `PlanInput` (`kdPlan.ts`).
- Produces:
  ```ts
  export interface KdFigure { id: string; figure: string; title: string; caption: string; runLabel: string;
    plan: PlanInput; view: Partial<KdView> }
  export const KD_FIGURES: KdFigure[]; // the nine rows of "Settings pinned from the result files", in that order
  export const figureSet = (f: KdFigure) => `paper ${f.runLabel}`; // the set name the runs get (label minus seed)
  ```
  `figure` is the paper's label (`"fig:kdratio"`), `title` a short name for the dropdown ("Box queries, uniform and
  clustered (fig. kdratio)"), `caption` the paper's caption from `paper/sections.tex`, shortened to one sentence.

- [ ] **Step 1: Failing tests** in `paperPresets.test.ts`, one per preset, asserting `planRuns(f.plan)` exactly
  (count and every field), e.g.:
  - `kdratio`: 4 runs; all `n` 1000000, `leaf` 20, `mode` "data", `shortcut` true; dists {uniform, clustered} × seeds
    {1, 2}; `f.plan.pcl` false.
  - `shortcut`: 16 runs (2 n × 2 dists × 2 seeds × shortcut off/on).
  - `pcl-time`, `pcl-l1`, `pcl-llc`, `updates-pair`: identical plans (`toEqual`), 4 runs, `pcl` true, `depth` 0, and one
    `runLabel` "pcl".
  - `updates-split`: 6 runs, seeds 1–3, `view.aggregate` "median".
  - `pcldepth`: 4 runs, clustered, seed 1, depths [8, 10, 12, 14], `view.layout` "depth".
  - `machines`: 2 runs, uniform, `view.ratios` true.
  - every view's `queries` are written `group|what`; ids are unique.
  And in `kdPlan.test.ts`: `"planRuns crosses shortcuts"`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the presets with the values of the table; a comment on each names the result files or
  script it follows (the table's sources).
- [ ] **Step 4: Run** `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "paper presets: one per figure of the kd comparison, settings pinned by tests"`

### Task 5: The runner: figure picker, shortcut row, show after the run

**Files:**
- Modify: `frontend/src/features/compare/KdRunner.tsx`, `frontend/src/features/compare/KdPanel.tsx` (wiring only)

**Interfaces:**
- Consumes: `KD_FIGURES`, `figureSet` (Task 4); `onShow` (Task 3); `PlanInput.shortcuts` (Task 4).
- Produces: `KdRunner` props become `{ onResult(doc: ResultDoc): void; onShow(set: string, view: Partial<KdView>): void;
  sets: string[] }` (`sets`: the set names already loaded, to offer "Show the last run"). `onRan` and `kdKeyOfDoc` go.

- [ ] **Step 1:** A **Shortcut** row in step 2 "Trees": `Chips` `on` / `off`, default `on`; sent as `shortcut` in
  `api.kd`, and named in the progress message when off.
- [ ] **Step 2:** Replace the "Paper settings (quick)" button with a **Paper figure** `Choice` at the top of the
  runner ("none" first, then `KD_FIGURES` by `title`); under it the preset's `caption` as a `Note`. Choosing one fills
  every step from `f.plan` (sizes and leaves added to the chip options as `choosePaper` does today; distributions through
  `offered`), sets the run name to `figureSet(f)`, and, if `sets` includes `figureSet(f)`, shows a **Show the last run**
  button that calls `onShow(figureSet(f), f.view)` without running. Changing any setting by hand afterwards clears the
  chosen figure (the form no longer is the paper's).
- [ ] **Step 3:** During a run, after each finished request call `onShow(label, view)`, where `view` is the chosen
  figure's view or, with no figure, `{ ns: [c.n], dists: [c.dataset ?? c.dist], queryMode: c.mode, leaf: c.leaf }`
  (today's behaviour).
- [ ] **Step 4: Run** `npm run check` — PASS.
- [ ] **Step 5: Commit** `git commit -m "kd runner: paper figure picker and shortcut switch; the panel shows the figure's view"`

### Task 6: Browser test, decision, plan

**Files:**
- Modify: `frontend/e2e/kd.spec.ts` (the two tests look for the distribution `combobox` ("uniform 3D",
  `${name}.csv`); distributions are now chips: look for a pressed button with that text instead)
- Create test in `frontend/e2e/kd.spec.ts`: `"a paper figure fills the form"`: choose "fig. kdratio" and check that the
  Points chips have only `1M` pressed, Shortcut has only `on`, PCL is off and the run name is `paper kdratio`. Then, to
  keep the test short, add `2k`, unpress `1M` (the figure choice clears), press Run, and expect the chart with the
  Queries, Points and Distributions chip rows.
- Modify: `docs/decisions.md` (entry 2026-12-10: presets per figure in the existing tabs, not a Paper tab; quick
  presets dropped; shortcut off/on as separate series; median only for fig:updates (a); PCL off in the shortcut preset;
  evidence: the spec)
- Modify: `docs/plan.md` (Part 1 done; Parts 2 and 3 of the spec next)

- [ ] **Step 1:** Update and add the e2e tests; run `make e2e` (needs the backend built: `make build` once) — PASS;
  screenshots in `frontend/test-results/`.
- [ ] **Step 2:** Write the two doc entries.
- [ ] **Step 3: Run** `make test` (C++, frontend, `check-docs`) — PASS.
- [ ] **Step 4: Commit** `git commit -m "kd tab: browser test of a paper figure; decision and plan"`

### After the plan (main session)

Run one real preset on the laptop (`kdratio`, about 4 minutes) and compare the shape with `paper/figures/kdratio.pdf`:
the quadtree well ahead on box 0.1 clustered (ratio near 0.04) and near level on box 0.01 uniform (near 1.2). Report the
ratios to the owner; that is the first real use of the feature.
