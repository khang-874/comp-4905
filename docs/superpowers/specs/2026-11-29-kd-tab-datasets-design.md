# Compare with libraries: data sets, upload and a stepped runner (design)

2026-11-29. First pass: 2D only. Status: waiting for approval.

## Intent

The "Compare with libraries" tab runs the quadtree against nanoflann's kd-tree and PCL's octree on generated points
only. The goal is to run the same comparison on a real or uploaded point set, and to make the runner form
(`KdRunner.tsx`, one wrapped row of chips) readable as three steps. Why: the results the project can defend come from
real data (GeoNames, taxi), and a reader of the report should be able to rerun them on their own file.

## Goals

- A data source choice: generated points, or a data set the user uploaded (plus any CSV already in `data/`, as a preset).
- Upload with validation and a summary shown before the file can be picked. Uploaded files are kept on the server and
  appear in the data set list next time (decision of 2026-11-29).
- Nothing is downloaded: no crawling, no fetching from the network, by the page or the server (decision of 2026-11-29).
  Public data is the user's to download and upload.
- A stepped runner: 1 Data, 2 Trees (kd leaf size, PCL octree and depth), 3 Run (name, button, estimate).
- A run on a file records the file (name and sha256) in its result, so a result says which data it came from.

## Non-goals (first pass)

- 3D. A file with 3 columns is rejected with a clear message; native 3D comes second (see Later).
- Projecting 3D onto 2D, ever (it changes the data's density, so the comparison would not be fair).
- Downloading or crawling any data. The `scripts/prepare_*.py` scripts stay manual.
- Hardware counters, other tabs, changing how the quadtree or kd-tree are built or timed.

## Constraints

- `AGENTS.md`: benchmark logic stays in `bench/experiment.*` and `bench/kd_compare.cpp`, shared by CLI and server; an
  endpoint change updates `docs/api.md` and `frontend/src/api/client.ts`; a decision goes in `docs/decisions.md`; a
  result family needs a `docs/results-index.md` row; `make test` passes.
- Memory: a run needs 2n distinct points; n is limited by the file (distinct / 2).
- Uploads: size cap 200 MB (the server reads the body into memory), stored under `data/uploads/` (git-ignored, like
  `data/`). The server is local; no authentication is added.

## Approaches considered

1. **Server keeps a data folder; upload writes into it (chosen).** One list serves uploads and presets; a result
   can name its file. Cost: files stay on disk.
2. Upload sent with each run and deleted. No storage, but a big file is re-sent for every size and leaf choice, and a
   result cannot name its data afterwards. Rejected.
3. Only a path typed into the page, read from the server's disk. Simplest, but useless when the page is on another
   machine than the server (the plan's PC server). Rejected.

## Design

**Files.** `data/uploads/*.csv` (uploads) and any `data/*.csv` already on the machine (presets, e.g. `geonames-2m.csv`
made by hand with `scripts/prepare_*.py`; none on a fresh machine). The server lists both with name, rows, distinct points, bounding box, size and sha256.

**Validation (on upload, `backend/bench/dataset.{hpp,cpp}`, no HTTP in it so it is tested alone).** Accept CSV text
with comma, space or tab separators, an optional `# sqt-grid 4294967296` first line, and at most one header line
(a first line with non-numeric fields). Reject, naming the line: a column count other than 2 (3 columns say "3D comes
later"), a column count that changes, a non-numeric, NaN or infinite value, fewer than 2,000 distinct points, a file
over the size cap, an empty or unreadable file. Report: lines read, lines dropped, duplicates (stored once, as in all
runs), distinct points, bounding box, and the largest n the file allows (distinct / 2).

**Stored form.** The upload is converted once: duplicates removed, rows shuffled with a fixed seed (so a prefix of
the file is a random subset and `--n` means what it says), coordinates mapped onto the 2^32 grid by one scale factor
for both axes (shape kept, unlike `load_points_csv`'s per-axis stretch), and written with the `# sqt-grid` first line.
The result is the same format the prepare scripts write, so the existing loader and `run_app` read it unchanged.
Uploads always get this rescale: a `# sqt-grid` line in an upload is a comment (builder's call, 2026-11-29: a file
filling a tiny part of the domain makes the fraction-of-domain boxes return every point). Presets in `data/` keep theirs.

**kd run on a file.** `run_kd` stops rejecting `csv`: the stored points are the first n distinct rows and the held-out
points the next n, as `run_app` does. The generated-distribution path is unchanged. The run config carries the file
name and hash into the result file.

**API.** `GET /api/datasets` (list), `POST /api/datasets` (upload; body is the file, name in the query; responds with
the summary or a 400 naming the line), `POST /api/kd` takes `dataset: "<name>"` instead of `dists`. Documented in
`docs/api.md`, typed in `client.ts`.

**Interface.** The runner becomes a card of three numbered steps. Step 1 has a source switch (Generated / My data sets).
Generated shows today's chips (points, distributions, queries, seeds). My data sets shows a dropdown of files with their
summary line and an Upload button (file picker and the validation report), plus point counts (clamped to the file's
limit), queries and seeds. Step 2: kd leaf size, a PCL octree switch with depth chips shown only when it is on. Step 3: run
name (default `kd run HH:MM:SS`), the button, the estimate. Result sets from files appear in the existing result-set
dropdown under their own name.

## Left to the builder

Exact copy of messages, the chart's handling of a "data set" result set (it groups by distribution today; a file is its
own group), and the size estimate for files.

## Later (second pass; done 2026-11-30, see decisions)

Native 3D: generalise `run_kd`, the nanoflann and PCL wrappers and the result rows to `D`; first check that the timed
quadtree path (the whole-cell shortcut sorts by a Morton key, which needs 96 bits for 3 axes of 32) works at `D = 3`.
