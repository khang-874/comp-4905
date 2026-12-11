# Result sets: archive what the report does not draw, one set at a time in Compare variants

Date: 2026-12-11. Status: approved by the owner in conversation.

## Why

The Compare variants tab lists all 371 files of `results/`. About half are kd comparisons it cannot draw, the newest
file it ticks on load is often one of them, so the default view reads "(no data)", and the other views are listed
whether the ticked sets have data for them or not. Overlaying several sets in one chart is not how the owner compares
runs: they run, look, switch, and screenshot. Most files record what was tried along the way; the owner wants that
history kept (it backs the report's "what did not work" text) but out of the tabs. No experiment is rerun.

## Goals

- `results/` holds only the files a figure or table of the report is drawn from; everything else moves to
  `results/archive/`, still indexed and checked.
- Compare variants shows one result set at a time, picked from a dropdown, with the look and behaviour of the Compare
  with libraries tab.
- No option in the tab leads to an empty chart.

## Non-goals and anti-goals

- No reruns, no deleted files, no removed findings sections.
- No change to the Compare with libraries code; its list shrinks because the files moved.
- Not: two result sets on one chart (comparison is by switching and screenshots).
- Running the GeoNames figure and the profile table from the libraries tab is the next feature (`docs/plan.md`, item 6).

## Approaches considered

1. **Move unreferenced files to `results/archive/`** (chosen). The server lists only the top level of `results/`, so
   the tabs drop them with no server change; the split is visible in the repository.
2. Keep files in place and mark them hidden in `docs/results-index.md`, filtered by the server. No path churn, but
   whether a file shows would depend on parsing a doc. Rejected.
3. Delete the old files and rerun what the report claims (about 8 to 15 hours of machine time, and the history of
   reverted code cannot be rerun at all). Rejected by the owner: wastes running time and dismisses earlier work.

## The rule

A file stays in `results/` if and only if a figure or table of the report (`docs/report-draft.md`,
`scripts/make_figures.py`) is drawn from it. Mentioned in the text only is not enough (owner's call, confirmed).

Kept (47 files):

| Report item | Files |
|---|---|
| fig:hardware, the hardware table | `hw5 *` except the four old GeoNames files with the wrong n (`hw5_table.py`, `OLD_GEONAMES`): 12 |
| fig:updates (a) | `step1 overlay on seed 1..3`, uniform, 100,000 and 1,000,000: 6 |
| fig:shortcut | `step2 kd shortcut-on/off data seed 1, 2` (2026-11-20, before the occupied-cell rule; the figure's kd and shortcut-off columns match these files within 0.5 percent): 4 |
| fig:kdratio | `rerun step2 kd shortcut-on data seed 1, 2`: 2 |
| fig:pcl, fig:updates (b), fig:pcldepth, the PCL tables | `pcl kd data seed 1, 2`: 2; `pcl depth *`: 13 |
| tab:machines | `kd1m 20 data seed 1, 2` (laptop): 2; `cmp new *`: 2 |
| the GeoNames figure | `occ-rule new geonames shortcut on n=1000000 seed 1, 2`: 2 |
| the profile table | `profile uniform`, `profile clustered`: 2 |

fig:simulated and fig:perlevel have no saved file (their numbers came from commands); their presets regenerate them.
The builder checks each row against the figure's numbers before moving anything (for example that fig:shortcut uses
the `data` query mode and that `pcl_table.py`'s `QMODE` is `data`); a row that turns out wrong is corrected here.

## The archive

- `results/archive/*.json`, same file names, contents untouched (`git mv`).
- `scripts/check_results.py` checks both folders; `docs/results-index.md` gets a column "Where" (`results` or
  `archive`), and a family split between the two (hw5, step1 overlay, rerun step2 kd, pcl kd, kd1m, occ-rule) says
  which files are where.
- The table scripts that glob `results/*.json` (`sweep5_table.py`, `hw5_table.py`, `pcl_table.py`, and any other the
  builder finds) read both folders, so the findings' tables still regenerate.
- Paths `results/<file>` in `docs/findings.md`, `docs/report-draft.md`, `docs/shortcut.md` and other docs that name an
  archived file become `results/archive/<file>`.
- `docs/decisions.md` gets an entry for the move and the rule.

## Compare variants

Today: tick boxes per file (`ResultSetFilter`), setting filters, and one view dropdown whose options are the metrics of
the ticked files plus six other views always listed.

After, laid out with `ViewRow` as in `KdPanel`:

```
Result set   [ hw5 uniform n=1000000 · 2026-11-22 23:45 (newest) ▾ ]
View         [ Simulated L1 misses / operation ▾ ]
Show         the setting filters of this set
             chart
```

- A result set is one label without its trailing " seed N", with all its files, as in the libraries tab (`kdSets`).
  Newest first, the newest selected on load. Only sets that have runs this tab can draw are listed (no kd-only or
  walk-only or app/profile-only sets).
- A sweep run in the tab joins the list and is selected; the "Reproduce a figure" presets keep selecting their own set.
- View lists only the metrics and views the selected set has data for; if the current view has none after a switch,
  the first available one is chosen. The "(no data)" entry goes.
- The mixed and churn views read the selected set, not every file.
- Empty state: a note like the libraries tab's when no set is listed.
- `ResultSetFilter` goes if nothing else uses it; the tab's e2e test and `docs/report-draft.md`'s description of the tab
  ("Tick the ones to overlay") are updated.

## Left to the builder

Where the "can this tab draw it" test and the per-set view list live (a pure `.ts` module with a Vitest test, per
`AGENTS.md`), and how session sweeps without a file are named (the existing `unsavedName`).

## Done when

`make test` and `make check-docs` pass, `make e2e` passes, `git status` shows 324 renames into `results/archive/` and
no content change to any result file, and the two tabs list only the kept sets.
