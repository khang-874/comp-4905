# Paper figure presets: rerun every figure of the paper from the app

Date: 2026-12-10. Branch: `paper-figure-presets`. Status: approved by the owner on 2026-12-10, with the designer's recommendations for Q1 and Q2.

## Why

The owner told the supervisor that every result and graph of the paper can be replicated. Today the paper's figures
are drawn by `scripts/make_figures.py` from numbers copied by hand out of `docs/findings.md`; nothing ties those numbers
to a run that can be repeated with one action, and findings.md may be stale or wrong in places. The owner wants a
second, independent point of certainty: from the web app, one click per figure reruns that figure's experiment with the
paper's exact settings, on the machine that runs the server, and the app's interactive chart then shows the result
arranged like the paper's figure. The owner (and any reader of the repository) checks the paper against that.

## What counts as a match

- Simulated figures: **exactly the paper's numbers at the precision the paper prints**, given the same cache model
  (see "Decided with the owner"). The one allowed difference is 0.01 in a level the paper does not show (L2), which
  moves with where the arena lands in memory. Evidence, 2026-12-10 on the laptop, `sqt_bench --mode sim --alloc arena
  --variant baseline,tower32 --op locate --dist uniform --seed 1`: three runs at 100,000 and two at 1,000,000 gave L1 /
  last level 20.75 / 4.79, 9.10 / 1.74, 29.21 / 13.28, 13.16 / 5.41 every time (the paper's values); L2 moved by 0.01
  (12.47 / 12.48). A larger difference means the code or the settings changed; that is what the check is for.
- Timing and hardware-counter figures: the same shape and ratios (who wins, by roughly how much). Nanoseconds differ
  between machines and between runs; that is expected and not a failure.

## Goals

1. For every data figure and the table of the paper, a **paper preset** in the tab where that kind of result already
   lives. Choosing it sets the run form to the figure's exact settings (sizes, distributions, seeds, leaf size, shortcut,
   PCL depth, query mode), shows how long the run will take, and one press runs it.
2. When the run finishes, the tab's chart shows it **arranged as in the paper**: the same queries, sizes, distributions
   and structures, in the same grouping. The view stays interactive: the user can untick, tick more, or explore.
3. The Compare with libraries tab gets **tick boxes** for which queries, which point counts and which distributions are
   drawn. Every query is still run; the ticks only choose what is shown.
4. Each preset names its figure by the paper's label (`fig:kdratio`, …) and caption, so the user knows which figure it
   reproduces.

## Non-goals

- Showing the paper's own numbers in the app, or a side-by-side "paper vs rerun" view. The owner compares by reading.
- Changing `scripts/make_figures.py` or the paper's figures.
- Reproducing numbers of the text that came from throwaway code that is not in the repository (for example the
  "scratch variants of the search" in the profile section, `sec:res-profile`).
- The three diagrams (`fig:ref`, `fig:morton`, `fig:leafgain`): they hold no measured data.
- Making the server's runs as quiet as the scripts' (the scripts pin a CPU with `--pin`; the server does not). The app
  says so, as it already does.

## Anti-goals (would make this a failure even if it works)

- A preset whose settings differ from what produced the paper's figure (wrong sizes, seeds, leaf, query mode,
  distribution, shortcut, depth). The settings below come from the scripts and result files named in each
  `make_figures.py` docstring; the builder re-checks each against those files.
- A chart that silently mixes result sets (older code, other settings) into a figure. One preset run = one result set,
  as today.
- Duplicating benchmark logic in the server or the frontend (`AGENTS.md`, "Layout and dependency rules").

## Constraints (from AGENTS.md)

- Endpoint or result-format changes update `docs/api.md` and `frontend/src/api/client.ts` in the same change.
- Computation over results lives in plain `.ts` modules with Vitest tests (`kd.ts`, `kdPlan.ts`, `paperPresets.ts`
  already follow this).
- Colours only from `frontend/src/lib/colors.ts`; shadcn components through `npx shadcn add`.
- Hardware numbers only from the untraced (`NullTracer`) Release build; unreadable counters are `null` / "n/a", never 0.
- Benchmark commands with large outputs need a memory cap (AGENTS.md, "Running long benchmarks"); the server caps
  `/api/kd` at 2,000,000 points and depth 16 already.
- A decision gets an entry in `docs/decisions.md`; this design's choice (presets in existing tabs) is one.
- After a backend change: `make build`, restart `make serve`.

## Approaches considered

- **A. A new "Paper" tab**: one entry per figure, each with a Run button and its own layout copying the paper.
  Closest to the paper, but a separate place from the interactive tabs, and a second set of charts to maintain.
- **B. Presets in the existing tabs** (chosen by the owner): a "Paper figure" picker in Compare with libraries and in
  Compare variants. Choosing a figure fills the run form and, after the run, sets the chart's ticks. Keeps everything
  in the interactive views; figures that no existing chart can draw get a new view inside the tab that owns them.
- (Dropped) Redrawing figures from the committed result files only: catches copy errors but not stale files or changed
  code, which is what the owner wants to check.

## Figure by figure

Settings are from the scripts and files named in each `make_figures.py` docstring. "Server today" says whether the
existing endpoints can run it.

**Where a preset's settings come from (decided, the designer's call).** The `config` recorded in the result files that
produced the figure wins over the text of findings.md and over a script's defaults. Where a docstring names files
(`kdqueries`, `kdratio`: the "rerun step2 kd shortcut-on data seed 1/2" files, `pcldepth`), use those. Where it names only
a findings section, take the files that section names by label (`step1 overlay *`, `step2 kd shortcut-on|off *`,
`pcl kd data seed *`, `hw5 uniform *`), and read their `config`. If two sources disagree, the builder writes down which
one the preset follows in the preset's comment, with the file name.

**How seeds are combined (decided).** Each row's `ns_per_op` is already the median over the run's repeats; the
figures then take the mean over seeds, as the tab does. One exception, `fig:updates` (a), takes the median of three
seeds: its preset carries `aggregate: "median"`, and `kdCompare` learns to take the median across seeds when asked.

**Shortcut and overlay (decided).** These are two flags. `fig:shortcut` varies `shortcut` (`run_step2.sh`:
`--shortcut on|off`); `fig:updates` (a) has `overlay` on (`run_step1.sh`: `--overlay on`, the paper's tree). Every
other preset sends both on (the defaults).

**One preset = several requests, one result set (decided).** `/api/kd` takes one `n`, `leaf`, `seed` and `shortcut`
per request. The runner already loops over requests and gives them one label, so they form one set (`setOf` strips
the seed). The set's entries must also be keyed by `shortcut` (and `overlay`), read from `run.kd.shortcut`, so that
`fig:shortcut`'s off and on runs are two entries of one set and are never averaged together. No server change.

### Part 1: Compare with libraries tab (no server change)

| Figure | Settings (all: tower32, arena, `/api/kd`) | Shown as | Missing today |
|---|---|---|---|
| `fig:kdratio` | n 1,000,000; uniform, clustered; queries at stored points (`data`); leaf 20; shortcut on; seeds 1, 2; PCL off | box side 0.01, box side 0.1, thin box, each × uniform, clustered; kd vs sqt; log axis | tick boxes; two distributions in one chart. "thin box" is one of `box side 0.1, aspect 10/100`: the builder finds which from the ratios in the docstring (0.92 uniform, 0.31 clustered) |
| `fig:shortcut` | n 100,000 and 1,000,000; uniform, clustered; `data`; leaf 20; shortcut **off and on**; seeds 1, 2 (`scripts/run_step2.sh`) | box side 0.1 only; kd, tower32 shortcut off, tower32 shortcut on, per (dist, n) | the runner never sends `shortcut` (the endpoint accepts it); the chart cannot put two runs that differ in the shortcut side by side |
| `fig:pcl` (a, b) | n 1,000,000; uniform, clustered; `data`; leaf 20; PCL depth auto; seeds 1, 2 (`run_pcl.sh` part 1) | locate, nn, box 0.01, box 0.1, update pair; sqt, kd, pcl; one panel per distribution | preset; tick boxes |
| `fig:pcl` (c, d) | same run | L1d and last-level load misses per operation (kd row fields `L1d-load-misses`, `LLC-load-misses`, as `scripts/pcl_table.py` reads them; each structure's row is picked by its `detail`, see `CTR` in that script), queries locate, nn, box 0.01, box 0.1 | a metric switch (time / L1 misses / LLC misses) in the tab; `KdRow` in `client.ts` lacks the two fields (add them, documented in `docs/api.md`). Needs readable counters (`perf_event_paranoid` ≤ 2), else "n/a" |
| `fig:pcldepth` | n 1,000,000; clustered; `data`; leaf 20; PCL depth 6–14 as in `run_pcl.sh` parts 2–3 (the builder reads the exact depths the figure uses from `pcl_table.py`); seed 1 | PCL locate and box 0.1 against depth; the quadtree as a dashed line | a "against PCL depth" view (x = depth) |
| `fig:updates` (b) | the `fig:pcl` run | the "erase + insert pairs" row; sqt, kd, pcl at 1,000,000 | preset only (reuses the `fig:pcl` run if present) |
| `fig:updates` (a) | n 100,000 and 1,000,000; uniform; `data`; leaf 20; overlay on; seeds 1, 2, 3 (`run_step1.sh`) | `update split` rows erase and insert; sqt vs kd | median across seeds (see "How seeds are combined") |
| `tab:machines` | n 1,000,000; uniform; leaf and query mode from the laptop's and the PC's 2026-11-11 files (the builder finds them by date and host); one column = this machine | ratio sqt / kd for locate, nn, box 0.01, box 0.1, ball 0.1 | a ratio readout (the tooltip has it; a small table under the chart is enough). Only the column of the machine that runs the server; the table's other column is the other machine |

### Part 2: Compare variants tab (`/api/sweep`)

| Figure | Settings | Shown as | Missing today |
|---|---|---|---|
| `fig:simulated` | baseline, compact, compact32, tower32; arena; locate; uniform; n 100,000 and 1,000,000; seed 1; 20,000 operations, warm-up a fifth; cache model: see Q1 | L1 and last-level misses per locate, one bar group per n | preset; a model choice (Q1) |
| `fig:perlevel` | baseline, tower32; arena; locate; uniform; n 100,000; breakdown on; cache model: see Q1 | (a) nodes read and blocks touched per locate; (b) L1 misses per skip level | preset; check the breakdown view shows both parts |
| `fig:hardware` | baseline, tower32 (the figure shows only these two, so the preset runs only these two, which halves the time; the original run had four); arena; locate; uniform; n 100,000 and 1,000,000; seeds 1, 2; hardware on (`run_step5_hw.sh`) | percent fewer L1 misses (simulated and measured) and percent less time, tower32 against baseline | preset; a "percent against baseline" view |

### Part 3: new server modes

In scope (the owner wants every figure), but planned last and separately: the request and response shapes of the two
new endpoints are designed in that plan, following `/api/kd` (same body fields where they mean the same thing, result
document with one run per combination, logic shared with the CLI in `bench/`).

| Figure | Settings | Missing today |
|---|---|---|
| `fig:kdqueries` | GeoNames, n 1,000,000, seeds 1, 2, leaf 20, shortcut on, `--mode app` (`run_occ_rule.sh`, RULE=new) | an endpoint for `--mode app` (logic in `bench/app_workload.cpp`, shared, not duplicated); the GeoNames file must be fetched (`docker compose run --rm data geonames` or `scripts/prepare_geonames.py`); a view of the app rows (nearest stored point, ε-neighbourhood, map windows of ~100 / 1,000 / 10,000 points, heat map, moves) |
| `fig:profile` | `sqt_bench --mode profile --n 1000000 --dist uniform --kd-leaf 20 --seed 1` (findings "Why fewer misses did not make the quadtree faster") | an endpoint for `--mode profile` (`bench/query_profile.cpp`); a view of its counters. Needs readable counters |

## How a preset behaves (proposal)

- **Where:** a "Paper figure" dropdown at the top of the run form, replacing the "Paper settings (quick)" button in
  both tabs (`KdRunner.tsx`, `SweepForm.tsx`). Entries read "Fig. kdratio: box queries, uniform and clustered" with the
  caption as help text. "(quick)" presets go away: a check at other sizes is not a check of the paper.
- **Choosing an entry** fills the form, shows the estimated time (existing `estimateSeconds`), and names the run after
  the figure (`paper kdratio`), so the run is one result set with a recognisable label.
- **After the run**, the chart switches to that set and applies the figure's view: which queries, sizes,
  distributions and structures are ticked, and which metric (time / L1 / LLC) or view (bars by query, against depth).
- **Data model:** `paperPresets.ts` exists today with two quick presets (`PAPER_SWEEP_QUICK`, `PAPER_KD_QUICK`); it
  is rewritten so that each preset is one plain object: `{ id, label, caption, runs: PlanInput | SweepInput, view: {
  queries, sizes, dists, structures, metric, layout, aggregate } }`, with a Vitest test that every preset's run plan
  has the settings listed in this document. `PlanInput` (`kdPlan.ts`) gains `shortcuts` and `overlay`.
- **Saving:** app runs today go to the page, not to `results/` (the kd runner does not send `save`). Keep that (Q2).

## Tick boxes in Compare with libraries (proposal)

Every query of the run is drawn unless unticked. Above the chart, three rows of tick boxes built from the chosen
result set: queries (grouped as the tab groups them: locate, nn, box, ball, update, …), point counts, distributions. The
leaf size and query mode stay dropdowns (a figure never mixes them). Each ticked (point count, distribution) gets its
own bar group under each query, like `fig:kdratio`:

```
queries: [x] locate [ ] nn [x] box 0.01 [x] box 0.1 [ ] ball ...
points:  [ ] 100,000 [x] 1,000,000      distributions: [x] uniform [x] clustered
box 0.01  uniform    ███ kd  ████ sqt
          clustered  ██████ kd  ███ sqt
box 0.1   uniform    ...
```

`kdResolve` / `kdCompare` in `kd.ts` change from one entry to a set of entries; the existing tests are extended.

## Decided with the owner

- **Cache model of the simulated figures: a fixed "laptop (paper)" model.** `fig:simulated` and `fig:perlevel` were run
  on the laptop (host `archlinux`) with its "machine" model: L1 48 KiB 12-way, L2 512 KiB 8-way, L3 4 MiB 16-way, 64-byte
  lines. On another machine (the PC: L1 32 KiB 8-way, L2 256 KiB 4-way, L3 12 MiB 16-way) the server would simulate its
  own caches. `/api/sweep` gains an optional `hierarchy` (the levels, as `/api/simulate` already accepts) and the
  presets of Part 2 send the laptop's levels, so the figures come out alike on any machine. The set-associative model
  depends on the arena's addresses (`scripts/sim_check.py`), so expect small differences, not exact equality. This is a
  backend change in Part 2: `docs/api.md`, `client.ts`, an entry in `docs/decisions.md`.
- **Preset runs stay in the page**, as the kd runner's runs do today; they are not written to `results/`, so a click
  never needs a row in `docs/results-index.md`.

## Left to the builder

- Exact query names (`what`) and `detail` values per figure, read from the result files the docstrings name.
- How the 'against depth' and 'percent against baseline' views look, within the tab's existing chart style.
- Order inside each part; each part is its own plan and can be shipped on its own.
