# Paper figure presets, Part 2: Compare variants — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In the Compare variants tab, a "Reproduce a figure" choice reruns fig:simulated, fig:perlevel and fig:hardware
with the paper's settings on the machine that runs the server, and the tab then draws each panel as the paper does.

**Architecture:** The sweep already simulates, records the miss breakdown and (in 2D) reads hardware counters. One
backend change: `/api/sweep` takes a `dataset` (an uploaded or preset point file), as `/api/kd` does, through one shared
helper. The frontend gains plain-data presets (`SWEEP_FIGURES`), three views drawn from the result files (bars at each
size, one locate's nodes and blocks, percent against the baseline), lines for the per-level misses, and a figure picker
in `SweepForm` like the kd runner's.

**Tech Stack:** C++20 server (`backend/server/main.cpp`), React 19 + TypeScript strict, Recharts via shadcn chart,
Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-10-paper-figure-presets-design.md` (Part 2, "How a preset behaves",
"What counts as a match", "Decided with the owner"). Part 1 (merged) is the model: `frontend/src/features/compare/
paperPresets.ts`, `KdRunner.tsx`, `KdPanel.tsx`.

## Global Constraints

- **Do not touch the report**: `docs/report-draft.md`, `docs/report-notes.md`, `paper/` (owner's instruction).
- AGENTS.md applies: computation in plain `.ts` with Vitest tests; colours only from `frontend/src/lib/colors.ts`;
  do not hand-edit `components/ui`; an endpoint change updates `docs/api.md` and `frontend/src/api/client.ts` in the same
  change; a counter that could not be read is "n/a", never 0; hardware numbers only from the untraced run (the sweep's
  `run_hardware` already is); do not touch `results/`.
- Simulated runs use the machine model of the computer that runs the server (decisions 2026-12-10); no fixed model.
- Build C++ with `cmake --build build` (the sandbox cannot run `make build`, which reconfigures). After a backend change
  the owner runs `make build` and restarts `make serve`; never kill the owner's servers.
- Preset runs stay in the page (no `save`), labelled `paper <runLabel>`, one result set per preset run.
- Frontend checks: `cd frontend && npm run check`. Browser checks: `npm run build && npx playwright test e2e/<spec>`
  (starts its own server on 18080).

## Review Focus

1. **GeoNames or taxi not on the server** (the normal case on a fresh clone): the hardware preset runs the uniform
   groups and the note under the picker names the missing files and the command to fetch them; no request fails
   half-way. Test in Task 4.
2. **Counters unreadable** (`perf_event_paranoid` > 2): the "measured" bars are n/a, not 0 and not a 100% gain. Test in
   Task 3 (`vsBaseline`).
3. **Older result files** without `breakdown.distinct_nodes` or without `hw`: views skip them with a note, no crash.
   Tests in Task 3.
4. **Two machines' runs in one view** (the owner's laptop and PC sets both loaded): the views only draw the shown
   result sets; a preset run shows only its own set. Task 5.
5. **`dataset` combined with `dists`** in one sweep request: 400, as `/api/kd`. Test in Task 1.

## Settings pinned from the scripts and findings

| id | figure | runLabel | sweep requests (all: arena, op locate, seed per request, `sim_queries` 20000, `warmup_frac` 0.2) | view |
|---|---|---|---|---|
| `simulated-l1` | fig:simulated (left) | `simulated` | ns 100,000 and 1,000,000; dist uniform; query_mode uniform; variants baseline, compact, compact32, tower32; seed 1 | bars at each size; metric "Simulated L1 misses / operation (machine model)"; values written on the bars |
| `simulated-ll` | fig:simulated (right) | `simulated` | same | same, metric the machine model's last level (`Simulated L3 …` on both machines; take the last level of the run's machine model, not a fixed name) |
| `perlevel-a` | fig:perlevel (a) | `perlevel` | n 100,000; uniform; query_mode uniform; variants baseline, tower32; seed 1 | one locate: `breakdown.distinct_nodes` ("nodes read") and `breakdown.distinct_blocks` ("blocks touched") per variant, bars with values |
| `perlevel-b` | fig:perlevel (b) | `perlevel` | same | L1 misses per skip level, one line per variant (baseline, tower32), x = skip level 0…max |
| `hardware` | fig:hardware | `hardware` | four groups, seeds 1 and 2 each, variants baseline and tower32, `queries` 200000, `repeats` 5, hardware on: (1) uniform, n 100,000, query_mode uniform; (2) uniform, n 1,000,000, query_mode uniform; (3) dataset GeoNames, n 1,000,000, query_mode data; (4) dataset NYC taxi, n 1,000,000, query_mode data | per group, tower32 against baseline: percent fewer simulated L1 misses (machine model), percent fewer measured `L1d-load-misses`, percent less time; group order as listed; labels "uniform 100k", "uniform 1M", "GeoNames 1M", "taxi 1M" |

Sources: `scripts/make_figures.py` docstrings (`simulated`, `perlevel`, `hardware`), `scripts/run_step5_hw.sh` (hardware:
seeds 1 2, sizes, `--query-mode`, 200,000 operations per repeat, median of 5 per the findings "Step 5, hardware"),
findings "Baseline: where the misses of one point location come from" and "Compact32 and tower32". The paper's
hardware run had four variants; the figure shows two, so the preset runs two (halves the time). The data-set file
names are those `docs/datasets.md` gives for the prepared files (`geonames-2m.csv`, `nyctaxi-2m.csv`); Task 4 reads the
names the server lists (`GET /api/datasets`, `source: "preset"`) and matches on them.

---

### Task 1: `/api/sweep` takes a data set

**Files:**
- Modify: `backend/server/main.cpp` (move the data-set block of `kd_compare` into one helper used by both; `sweep`
  gains the data directory and the `dataset` field)
- Modify: `docs/api.md` (`POST /api/sweep`: `dataset`, its limits and errors, as written for `/api/kd`)
- Modify: `frontend/src/api/client.ts` (only if the sweep request or result types need it; the request is untyped today)
- Test: the server's existing test place if there is one (`grep -rn "api/kd" backend/tests`); otherwise a scripted
  check in the report (see Step 3)

**Interfaces:**
- Produces: `POST /api/sweep` with `"dataset": "<name from GET /api/datasets>"` runs every combination with
  `dist = "csv"` on that file (`n` at most the file's `max_n`; `dataset` with `dists` → 400; `dim` that differs → 400),
  and each run's `config` has `dist: "csv"`, `dataset`, `dataset_sha256` — exactly as `/api/kd` documents.

- [ ] **Step 1:** Extract `apply_dataset(const json& body, RunConfig& base, const std::string& data_dir) ->
  std::optional<DatasetInfo>` (name yours) from `kd_compare`, unchanged in behaviour; `kd_compare` calls it; `sweep`
  calls it and, when it returns a file, uses `dists = {"csv"}` and checks every `n` against `max_n`.
- [ ] **Step 2:** `cmake --build build -j8` — compiles. `cd build && ctest` — all pass, including `trace_fingerprint`
  (no traced access may move).
- [ ] **Step 3:** Check by hand against a server on a free port (`build/sqt_server --host 127.0.0.1 --port 18082
  --static frontend/dist --results <scratch dir> --data <scratch dir>`): upload a small 2D csv (`POST
  /api/datasets?name=t`), then `POST /api/sweep` with `{"dataset":"t.csv","ns":[1000],"variants":["baseline"],
  "ops":["locate"],"alloc":"arena"}` → 200, `runs[0].config.dist == "csv"`; with `"dists":["uniform"]` added → 400; with
  `ns` above `max_n` → 400. Stop that server (by its PID only). Paste the outputs in the report.
- [ ] **Step 4:** `docs/api.md` and, if needed, `client.ts`. Commit.

### Task 2: The sweep figure presets

**Files:**
- Modify: `frontend/src/features/compare/paperPresets.ts` (add `SweepFigure`, `SWEEP_FIGURES`; remove
  `PAPER_SWEEP_QUICK` once Task 5 no longer uses it — keep it compiling in this task)
- Create: `frontend/src/features/curves/sweepFigures.ts` only if a pure helper does not fit in paperPresets.ts
- Test: `frontend/src/features/compare/paperPresets.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface SweepRequest { ns: number[]; dists?: string[]; dataset?: string; query_mode: "uniform" | "data";
    variants: string[]; ops: string[]; alloc: "arena"; seed: number; queries?: number; repeats?: number;
    group: string } // group: the label the figure gives these runs ("uniform 100k", "GeoNames 1M", ...)
  export interface SweepFigure { id: string; figure: string; title: string; caption: string; runLabel: string;
    requests(datasets: string[]): { run: SweepRequest[]; missing: string[] }; // datasets: names the server lists
    view: SweepFigureView }
  export type SweepFigureView =
    | { kind: "sizebars"; metric: "L1" | "last"; variants: string[]; ns: number[] }
    | { kind: "onelocate"; variants: string[]; n: number }
    | { kind: "perlevel"; variants: string[]; n: number; cacheLevel: "L1" }
    | { kind: "vsbaseline"; variant: "tower32"; baseline: "baseline"; groups: string[] };
  export const SWEEP_FIGURES: SweepFigure[]; // the five rows of the table above, in that order
  ```
  `requests` returns one request per (group, seed) in the table's order; for `hardware`, a group whose data set the
  server does not list is left out and named in `missing`.

- [ ] **Step 1: Failing tests** in `paperPresets.test.ts`, one per preset, with the table's values written literally:
  every field of every request (`toEqual` on the full list), `view` (`toEqual`), `figure`, `runLabel`; titles unique,
  captions one sentence without LaTeX. For `hardware`: with both data sets listed → 8 requests in order (uniform 100k
  seeds 1, 2; uniform 1M seeds 1, 2; GeoNames 1M seeds 1, 2; taxi 1M seeds 1, 2), `queries` 200000, `repeats` 5; with
  none listed → 4 requests and `missing` `["geonames-2m.csv", "nyctaxi-2m.csv"]`. Every request stays within the server's
  200-run limit.
- [ ] **Step 2:** Run — FAIL. **Step 3:** Implement. **Step 4:** `npm run check` — PASS. **Step 5:** Commit.

### Task 3: Pure functions for the three new views

**Files:**
- Modify: `frontend/src/features/compare/compare.ts` (or a new `frontend/src/features/compare/figures.ts`; one file,
  your choice, with its test next to it)
- Test: `compare.test.ts` (or `figures.test.ts`)

**Interfaces:**
- Consumes: `Source` (`features/curves/metrics.ts`), `Run` (`api/client.ts`), `variantOf`.
- Produces:
  ```ts
  // mean over the shown runs (seeds) of one metric, per variant and size
  export function sizeBars(sources: Source[], metric: "L1" | "last", variants: string[], ns: number[]):
    { n: number; values: Record<string, number | undefined> }[];
  export function oneLocate(sources: Source[], variants: string[], n: number):
    { variant: string; nodes?: number; blocks?: number }[]; // from breakdown.distinct_nodes / distinct_blocks
  export function perLevelLines(sources: Source[], variants: string[], n: number, cacheLevel: string):
    { level: number; values: Record<string, number | undefined> }[]; // misses per op on each skip level
  export function vsBaseline(sources: Source[], variant: string, baseline: string, groups: string[]):
    { group: string; simL1?: number; hwL1?: number; time?: number }[]; // percent less than the baseline
  ```
  `vsBaseline` assigns a run to a group by its config: generated `uniform` and `n` → "uniform 100k" / "uniform 1M"; a
  data set whose name starts with `geonames` → "GeoNames 1M", `nyctaxi` → "taxi 1M" (at n 1,000,000). Percent less =
  `100 * (1 - variant / baseline)` of the means over seeds; a missing or null counter gives `undefined` (never 0, never
  100). "last" is the last level of the run's machine model.

- [ ] **Step 1: Failing tests:** each function on small hand-made runs; `vsBaseline` with `L1d-load-misses` null →
  `hwL1` undefined while `simL1` and `time` are numbers; `oneLocate` on a run without `distinct_nodes` → fields
  undefined; `sizeBars` averages two seeds; `perLevelLines` divides the skip level's misses by `breakdown.ops`.
  Cross-check against the paper: build runs whose breakdown gives baseline 36.4 nodes / 36.4 blocks and tower32 27.8 /
  18.5 and assert those come out.
- [ ] **Step 2–5:** FAIL, implement, `npm run check` PASS, commit.

### Task 4: The views in the Compare variants tab

**Files:**
- Modify: `frontend/src/features/results/ResultsTab.tsx` (three views in `OTHER_VIEWS`: "At each size, as bars",
  "One operation: nodes read and blocks touched", "Against the baseline, percent less"; keep the existing ones)
- Modify: `frontend/src/features/compare/BreakdownPanel.tsx` (a `lines` option: the per-level chart as one line per
  variant, as fig:perlevel (b))
- Create: one component per new view under `frontend/src/features/compare/` (e.g. `SizeBarsPanel.tsx`,
  `OneLocatePanel.tsx`, `VsBaselinePanel.tsx`), using `ChartContainer`, `variantColor`, and the chart style of Part 1's
  `KdPanel` (values written on bars where the paper writes them: fig:simulated and fig:perlevel (a))

**Interfaces:**
- Consumes: Task 3's functions; the tab's `visible` sources (only shown result sets) and its `excluded` filters.
- Produces: views reachable from the view dropdown with keys `view:sizebars`, `view:onelocate`, `view:vsbaseline`; the
  breakdown view takes `lines?: boolean`.

- [ ] **Step 1:** Each view draws from `visible` sources only; each shows a `Note` when it has nothing to draw
  (no breakdown in these files, no hardware counters, no run at this size).
- [ ] **Step 2:** `npm run check` — PASS. Commit.

### Task 5: "Reproduce a figure" in the sweep form

**Files:**
- Modify: `frontend/src/features/curves/SweepForm.tsx`, `frontend/src/features/results/ResultsTab.tsx`
- Modify: `frontend/src/features/compare/paperPresets.ts` (remove `PAPER_SWEEP_QUICK` and its test)

**Interfaces:**
- Consumes: `SWEEP_FIGURES`, `api.datasets()`, `api.sweep`.
- Produces: `SweepForm` props gain `onShow(set: string, figure: SweepFigure)`; `ResultsTab` on `onShow` shows only the
  result set named `set` (hides the others with the results store's `setAll`/`toggle`), clears `excluded`, and selects
  the figure's view with its parameters.

- [ ] **Step 1:** At the top of the form, aligned with the steps like the kd runner (`pl-7`, divider below): a
  "Reproduce a figure" `Choice` ("none" first, then `SWEEP_FIGURES` by title), the caption as a `Note`, and the
  `missing` data sets with the fetch command (`docker compose run --rm data geonames|nyctaxi`, `docs/datasets.md`).
  Choosing a figure fills the form's visible settings where they map (sizes, variants, operations, distributions,
  seeds) and names the run `paper <runLabel>`; a "Show the last run" button when that set is loaded. Changing a setting
  by hand clears the figure (and the name, if it is still the figure's), as in the kd runner.
- [ ] **Step 2:** With a figure chosen, "Run sweep" sends the figure's `requests(...)` one by one (not the form's
  generic plan), each labelled `paper <runLabel> seed <k>`, merges them into one result set as today, and calls `onShow`
  after each finished request, so a run stopped half-way shows what finished.
- [ ] **Step 3:** Remove the "Paper settings (quick)" button and `PAPER_SWEEP_QUICK` (decision 2026-12-10: a check at
  other sizes is not a check of the paper).
- [ ] **Step 4:** `npm run check` — PASS. Commit.

### Task 6: Browser test and docs

**Files:**
- Modify: `frontend/e2e/sweep.spec.ts` (its test presses "Paper settings (quick)"; replace with: choose
  "fig. perlevel (b)", check the form shows 100k, baseline and tower32, run name `paper perlevel`; to stay short, change
  the size to 2k (the figure clears), run, and expect the sweep's chart)
- Modify: `docs/plan.md` (Part 2 done; Part 3 next)

- [ ] **Step 1:** `npx playwright test e2e/sweep.spec.ts` — PASS; screenshot to `test-results/`.
- [ ] **Step 2:** `docs/plan.md`. Commit.

### After the plan (main session)

Run the `perlevel` preset's sweep for real on the laptop (n 100,000, a minute) and compare with the paper: baseline
L1 20.75 and tower32 9.10 per locate in all, nodes 36.4 / 27.8, blocks 36.4 / 18.5 (the laptop has the paper's caches, so
these must match at the printed precision). Report to the owner; write the decision entry for the new views.

## Notes for whoever continues

- **Status (2026-12-10):** plan written and committed, not started; to be continued on the PC. No subagent was
  dispatched.
- **Check before Task 4:** the server lists presets only from `*.csv` directly in its data directory (`csv_files` in
  `backend/bench/dataset.cpp`, not recursive), while the prepare scripts write `data/geonames/geonames-2m.csv` and
  `data/nyctaxi/nyctaxi-2m.csv`. Find out how the server is pointed at them (`--data`, a link, or a copy;
  `docs/datasets.md`, `docs/docker.md`) before the "missing" message names a fix.
- On the PC, `make build` works; the `cmake --build build` advice in the constraints is only for the laptop sandbox.
