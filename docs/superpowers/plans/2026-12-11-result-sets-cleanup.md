# Result sets clean-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Archive the 324 result files no report figure or table is drawn from, and make the Compare variants tab
show one result set at a time with only the views that set has data for.

**Architecture:** Files move with `git mv` to `results/archive/`; the server already lists only the top level of
`results/`, so both tabs drop them without a server change. The checker and table scripts read both folders. The
tab's set grouping and view availability live in a new pure module `frontend/src/features/results/resultSets.ts`
(Vitest), and `ResultsTab.tsx` passes only the selected set's sources to the existing panels.

**Tech Stack:** Python 3 scripts, React + TypeScript (strict), Zustand, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-result-sets-cleanup-design.md`

## Global Constraints

- Result files are data: `git mv` only, no content change to any `.json` (AGENTS.md, "Rules for measurements").
- No rerun of any experiment; no findings section removed.
- Do not commit (AGENTS.md, "Conventions"); leave the changes in the working tree for the owner.
- No change to the C++ backend or the server; no change to the Compare with libraries code.
- `make test` (includes `make check-docs`) and `make e2e` pass at the end.

## Review Focus

1. A preset run ("Reproduce a figure") selects its own set after the change: `showSet` receives a source name, which
   must map to that source's set key. Test in Task 2 (`setKey` of an unsaved source is its name).
2. Two session sweeps with the same typed label stay two sets (their names are `x (not saved)`, `x (2, not saved)`).
   Test in Task 2.
3. Switching to a set that lacks the current view falls back to the first view the set has, never to an empty chart.
   Test in Task 2 (`fitView`).
4. The four old GeoNames `hw5` files have the same labels as kept files; they must land in the archive and the
   `hw5 *` index row must say `both`. Checked by Task 1, step 4.
5. A link in `docs/` to `results/<archived file>` must not break. Checked by Task 1, step 5.

---

### Task 1: Move the archived files, and keep the index, scripts and docs whole

**Files:**
- Move: 324 files `results/*.json` → `results/archive/`
- Modify: `scripts/check_results.py`, `docs/results-index.md`, `scripts/hw5_table.py:20`, `scripts/pcl_table.py:33,98,103,130,165`, `scripts/sweep5_table.py:25`
- Modify: `docs/findings.md`, `docs/report-draft.md`, `docs/decisions.md`, `docs/docker.md` (paths only, plus one decision entry), `AGENTS.md` (layout line for `results/`)

**Interfaces:**
- Produces: `results/` holds exactly the 47 kept files; `results/archive/` the other 324.

- [ ] **Step 1: Write the kept list** to the scratchpad as `keep.txt`, one name per line (45):

```
khang-tran-pc-2026-11-22T23-41-12.json  khang-tran-pc-2026-11-22T23-41-33.json  khang-tran-pc-2026-11-22T23-43-44.json
khang-tran-pc-2026-11-22T23-45-53.json  khang-tran-pc-2026-11-23T23-33-19.json  khang-tran-pc-2026-11-23T23-34-06.json
khang-tran-pc-2026-11-23T23-36-55.json  khang-tran-pc-2026-11-23T23-39-43.json  khang-tran-pc-2026-11-23T23-40-33.json
khang-tran-pc-2026-11-23T23-41-23.json  khang-tran-pc-2026-11-23T23-44-34.json  khang-tran-pc-2026-11-23T23-47-45.json
khang-tran-pc-2026-11-20T09-10-59.json  khang-tran-pc-2026-11-20T09-11-02.json  khang-tran-pc-2026-11-20T09-11-05.json
khang-tran-pc-2026-11-20T09-12-26.json  khang-tran-pc-2026-11-20T09-12-59.json  khang-tran-pc-2026-11-20T09-13-33.json
khang-tran-pc-2026-11-22T20-46-06.json  khang-tran-pc-2026-11-22T20-47-57.json  khang-tran-pc-2026-11-22T20-52-26.json
khang-tran-pc-2026-11-22T20-54-17.json  khang-tran-pc-2026-11-24T09-11-36.json  khang-tran-pc-2026-11-24T09-45-28.json
khang-tran-pc-2026-11-24T10-03-20.json  khang-tran-pc-2026-11-24T10-04-14.json  khang-tran-pc-2026-11-24T10-05-13.json
khang-tran-pc-2026-11-24T10-06-26.json  khang-tran-pc-2026-11-24T10-08-29.json  khang-tran-pc-2026-11-24T10-09-47.json
khang-tran-pc-2026-11-24T10-11-43.json  khang-tran-pc-2026-11-24T10-12-49.json  khang-tran-pc-2026-11-24T10-14-01.json
khang-tran-pc-2026-11-24T10-15-50.json  khang-tran-pc-2026-11-24T10-16-53.json  khang-tran-pc-2026-11-24T10-17-53.json
khang-tran-pc-2026-11-24T10-19-28.json  archlinux-2026-11-11T14-09-30.json      archlinux-2026-11-11T14-17-11.json
khang-tran-pc-2026-11-25T00-03-50.json  khang-tran-pc-2026-11-25T00-04-48.json  khang-tran-pc-2026-11-22T20-05-52.json
khang-tran-pc-2026-11-22T20-06-35.json  khang-tran-pc-2026-11-25T00-27-11.json  khang-tran-pc-2026-11-25T00-27-25.json
```

- [ ] **Step 2: Check the list against the figures before moving.** With a throwaway Python script (scratchpad),
  confirm from the files: fig:shortcut's `kd = [7896, 45851, 140370, 1229827]` and `on = [6907, 7523, 30423, 40299]`
  (`scripts/make_figures.py`, `shortcut()`) are the box side 0.1 medians of the kept `rerun step2 kd ... data` files,
  mean of the two seeds, to within rounding. `QMODE` in `pcl_table.py` defaults to `data` (already checked). If the
  shortcut numbers come from the `uniform` query-mode files instead, keep those four in place of the `data` ones and
  correct the spec's table. Then save the current output of `python3 -I scripts/hw5_table.py`,
  `scripts/pcl_table.py` and `scripts/sweep5_table.py` to the scratchpad (`before-*.txt`), for step 6.

- [ ] **Step 3: Move.** `mkdir results/archive`, then `git mv` every `results/*.json` not in `keep.txt`.
  Expected: `ls results/*.json | wc -l` → 45, `ls results/archive | wc -l` → 326, `git status --short results | grep -c '^R'` → 326.

- [ ] **Step 4: Teach the checker the archive.** In `check_results.py`: read `results/*.json` and
  `results/archive/*.json`; the index gains a column `Where` placed before the last column (the section stays
  `cells[-1]`), with values `results`, `archive` or `both`. Fail when a file's folder disagrees with its row
  (`results` row with a file in the archive, or the reverse); `both` accepts either. Messages name the path as
  `results/archive/<name>` for archived files.

- [ ] **Step 5: Update the index.** Add the `Where` column to every row of `docs/results-index.md`: `both` for
  `hw5 *`, `step1 overlay *`, `rerun step2 kd *`, `pcl kd *`, `kd1m *`, `occ-rule *`; `results` for `pcl depth *`,
  `cmp new *`, `profile uniform`, `profile clustered`; `archive` for every other row. In the description of each `both`
  row, say which files are kept and why (one clause, e.g. "the `data` seeds stay, drawn in fig:shortcut and
  fig:kdratio"). Rewrite the paragraph above the table: the archive holds files no figure or table of the report is
  drawn from; they stay indexed, are not shown in the tabs, and are not to be deleted.
  Run: `make check-docs` → `all result files are in the index (37 families)`, exit 0.

- [ ] **Step 6: Point the scripts at both folders.** `hw5_table.py`, `pcl_table.py`: glob `results/*.json` and
  `results/archive/*.json`; `sweep5_table.py`: the same under `a.results`. `hw5_table.py`'s `OLD_GEONAMES` keys stay bare
  file names (compare `pathlib.Path(path).name`).
  Run each script again and `diff` against its `before-*.txt` from step 2. Expected: no difference.

- [ ] **Step 7: Fix paths in docs.** For every archived name, replace `results/<name>` with `results/archive/<name>` in
  `docs/*.md` (`grep -rln "results/\(archlinux\|khang-tran-pc\)" docs`). Then
  `grep -rhoE "results/(archive/)?(archlinux|khang-tran-pc)-[0-9T-]+\.json" docs AGENTS.md | sort -u` and check that
  every path exists. Expected: none missing.

- [ ] **Step 8: Record it.** `docs/decisions.md`: entry dated 2026-12-11 — what (326 files to `results/archive/`, the
  rule "kept if and only if a figure or table of the report is drawn from it"), why (the tabs listed 371 sets, most
  history; the owner compares by switching and screenshots; no reruns), evidence (the spec, the kept table). `AGENTS.md`
  layout: `results/` line gains "`results/archive/`: files no report figure or table uses, indexed but not shown".
  Rules for decisions and findings: the results-index sentence mentions the `Where` column.
  Run: `make check-docs` → exit 0.

---

### Task 2: Result sets and the views each has (pure module)

**Files:**
- Create: `frontend/src/features/results/resultSets.ts`
- Create: `frontend/src/features/results/resultSets.test.ts`
- Modify: `frontend/src/features/compare/kd.ts:19` (export `setOf`)

**Interfaces:**
- Consumes: `Source` (`features/curves/metrics.ts`), `allMetrics`, `setOf` (now exported from `kd.ts`),
  `locateSizes` (`compare/figureChoices.ts`), `choices` (`compare/compare.ts`), `mixedChoices` (`compare/kd.ts`).
- Produces:
  - `export const OTHER_VIEWS: [string, string][]` (moved from `ResultsTab.tsx`, same six entries)
  - `export function setKey(s: Source): string`: `setOf(s.doc)` when `s.name` ends in `.json` (a saved file), else
    `s.name` (a session sweep, already unique).
  - `export interface VariantSet { key: string; created: string; names: string[] }`
  - `export function variantSets(sources: Source[]): VariantSet[]`: groups by `setKey`; keeps only sets with at
    least one run that has `sim`, `hw`, `breakdown`, `churn` or `mixed`; `created` the newest of its files; sorted
    newest first.
  - `export function sourcesOf(sources: Source[], key: string): Source[]`: that set's sources, each with `shown: true`.
  - `export function viewsOf(sources: Source[]): string[]`: `allMetrics(sources)` followed by the `OTHER_VIEWS` ids
    whose data is present: `view:breakdown` and `view:onelocate` if a run has `breakdown`; `view:churn` if a run has
    `churn`; `view:mixed` if `mixedChoices(sources).dists.length > 0`; `view:sizebars` and `view:vsbaseline` if
    `locateSizes(sources).length > 0`. Check each predicate against the panel's own data function
    (`compare/figures.ts`, `compare/compare.ts`) and use that function's condition if it differs.
  - `export function fitView(want: string, views: string[]): string | undefined`: `want` if in `views`, else
    `views[0]`.

- [ ] **Step 1: Write the failing tests** in `resultSets.test.ts`, with small hand-made `ResultDoc`s:
  - `variantSets` puts "hw5 uniform n=1000000 seed 1" and "... seed 2" (files `a.json`, `b.json`) in one set with key
    `hw5 uniform n=1000000` and `names` `["a.json", "b.json"]`, `created` the later of the two.
  - `variantSets` drops a set whose runs have only `kd` (and one with only `app`).
  - `variantSets` orders newest first.
  - `setKey` of `{ name: "e2e sweep (not saved)" }` is `"e2e sweep (not saved)"`; two unsaved sources with label
    `e2e sweep` give two sets.
  - `viewsOf` of a set with only `sim` runs includes `"Simulated L1 misses / operation (machine model)"` and
    `view:sizebars`, and excludes `view:churn`, `view:mixed`, `view:breakdown`.
  - `viewsOf` of a set with only `mixed` runs is exactly `["view:mixed"]` (plus any metrics `allMetrics` derives from
    mixed runs, if it does; assert what `allMetrics` returns for that doc).
  - `fitView("view:churn", ["a", "view:mixed"])` is `"a"`; `fitView("a", ["a"])` is `"a"`; `fitView("x", [])` is
    `undefined`.

- [ ] **Step 2: Run them to see them fail.** `cd frontend && npx vitest run src/features/results/resultSets.test.ts`
  → fails, module not found.

- [ ] **Step 3: Implement** the functions above in `resultSets.ts`; export `setOf` from `kd.ts` unchanged.

- [ ] **Step 4: Run them to see them pass.** Same command → all pass. `npx tsc --noEmit -p .` and `npx eslint src` clean.

---

### Task 3: Compare variants shows one set, laid out like the libraries tab

**Files:**
- Modify: `frontend/src/features/results/ResultsTab.tsx`
- Modify: `frontend/src/features/curves/CurveFilters.tsx` (remove `ResultSetFilter`, its only user is this tab)
- Modify: `frontend/src/state/results.ts` (drop `toggle`/`setAll` if nothing else uses them; `grep -rn "setAll\|\.toggle" frontend/src`)
- Modify: `frontend/e2e/sweep.spec.ts:30-32`
- Modify: `docs/report-draft.md:493` (the tab description), `docs/architecture.md` if it describes the tick boxes

**Interfaces:**
- Consumes: everything Task 2 produces; `ViewRow` from `compare/KdViewControls.tsx`.

- [ ] **Step 1: Update the e2e test first.** Replace the "Result sets" button lines with: the panel shows a row
  labelled `Result set` whose value contains `e2e sweep (not saved)`
  (`await expect(page.getByText(/e2e sweep \(not saved\)/)).toBeVisible()`), and the view dropdown has no option
  containing `(no data)` (open it, `expect(page.getByRole("option", { name: /no data/ })).toHaveCount(0)`, Escape).
  Run: `make e2e` → this test fails (the old tab has no "Result set" row).

- [ ] **Step 2: Rewrite the tab's selection.** In `ResultsTab.tsx`:
  - state `wantSet: string | undefined`; `sets = variantSets(sources)`; `current = sets.find(k === wantSet) ?? sets[0]`;
    `setSources = current ? sourcesOf(sources, current.key) : []`.
  - Every panel, `facets`, `filterSources`, `useOneSize`, `MetricChart` and `MixedPanel` get `setSources` (and its
    filtered form) instead of `sources`.
  - `views = viewsOf(setSources)`; the shown view is `fitView(view, views)`; the dropdown's options are the metrics of
    `views` plus the labelled `OTHER_VIEWS` entries in `views`. No "(no data)" option.
  - Layout: `ViewRow label="Result set"` with a `Choice` whose options are
    `[key, `${key} · ${when(created)}${i === 0 ? " (newest)" : ""}`]` (`when` as in `KdPanel.tsx:44`), then
    `ViewRow label="View"`, then `ViewRow label="Show"` holding `SettingFilters` and, for breakdown/churn, the size bar
    and "drawn as" choice.
  - `add` from the sweep form: after a run, select `setKey` of the added source. `showSet(name, figure)`: find the
    source by `name`, select its `setKey`, clear filters, show the figure (no `setAll`/`toggle`).
  - Empty state when `sets` is empty: a `Note` saying no result set this tab can draw yet; run a sweep on the left,
    or put `make bench` files in `results/`.

- [ ] **Step 3: Remove what is now unused**: `ResultSetFilter`, and the store's `toggle`/`setAll` if no user is left
  (the `shown` field stays: `kd` code reads it).

- [ ] **Step 4: Run the checks.** `make test` → passes (C++, types, lint, Vitest, check-docs). `make e2e` → passes;
  look at `frontend/test-results/sweep-form-ran.png`: one "Result set" row, the sweep's chart.

- [ ] **Step 5: Check by hand on the kept data.** With `make serve` running: Compare variants lists the six `hw5`
  sets (uniform/geonames/taxi × 100k/1M), newest selected, and every view in its dropdown draws a chart; Compare with
  libraries lists only `step1 overlay on`, `rerun step2 kd shortcut-on data`, `rerun step2 kd shortcut-off data`,
  `pcl kd data`, the `pcl depth` sets, `kd1m 20 data` and `cmp new` sets.

- [ ] **Step 6: Docs.** `docs/report-draft.md:493`: "*Result set* picks one saved set (a label with its seed files) or
  a sweep of this session; the views listed are the ones that set has data for." Same wording wherever
  `docs/architecture.md` describes the tick boxes. `make check-docs` → exit 0.
