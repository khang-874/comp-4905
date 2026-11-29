# Compare with libraries: data sets, upload and a stepped runner (implementation plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the Compare with libraries tab run the quadtree/nanoflann/PCL comparison on an uploaded 2D CSV file, and turn its runner form into three steps (Data, Trees, Run).

**Architecture:** A new `bench/dataset.{hpp,cpp}` validates an upload and writes it in the stored form (deduplicated, shuffled, one uniform scale, `# sqt-grid` first line) that `load_points_csv` and `run_app` already read. The server lists and stores files under `data/uploads/` (plus presets in `data/`), and `/api/kd` takes `dataset` instead of `dists`. `run_kd` stops rejecting `csv`. The frontend runner is split into steps with the combination logic in a tested `.ts` module.

**Tech Stack:** C++20 (CMake, plain `CHECK` test executables, cpp-httplib, nlohmann json), React/TypeScript/Zustand, Vitest.

**Spec:** `docs/superpowers/specs/2026-11-29-kd-tab-datasets-design.md`

## Global Constraints

- 2D only; a 3-column file is rejected with a message saying 3D comes later. No projection, ever.
- Nothing is downloaded or crawled by the page or the server.
- Upload cap 200 MB; minimum 2,000 distinct points; uploads land in `data/uploads/` (git-ignored).
- Benchmark logic stays in `bench/`; the server only maps HTTP to it (`AGENTS.md`).
- An endpoint change updates `docs/api.md` and `frontend/src/api/client.ts` in the same task.
- A decision gets an entry in `docs/decisions.md` (Task 5). Do not edit `results/`.
- **Do not commit** (`AGENTS.md`, "Do not commit unless asked"); this overrides any commit step a skill suggests. Stop at the end of each task with the checks green.
- Build in the scratchpad (`$S/b2`, `$S` = `/tmp/claude-1001/-home-khang-code-comp-4905/a8a5dfb8-a58f-4ad5-9d8d-a2a8a61fc6eb/scratchpad`), not in `build/`; the user's server keeps running from `build/`. Backend changes end with: "run `make build` and restart `make serve`".
- No browser is available: verify the frontend with `tsc`, `eslint`, `vitest`, `npm run build`, and say the page was not seen rendered.
- C++ 120 columns (`.clang-format`); no `-march=native`.

## Review Focus

Failure modes the spec implies that a user will hit, each pinned by a test in the task named:
1. A file name like `../x`, `a/b.csv`, or one that already exists must give a 400 and write nothing outside `data/uploads/` (Task 2).
2. Windows line endings, a UTF-8 BOM, blank lines and tab or space separators are accepted like plain CSV (Task 1).
3. All points on a line (one axis has zero span) works; all points identical is rejected, never a divide by zero (Task 1).
4. `n` larger than the file allows (distinct / 2) is a clear 400, not a crash or `bad_alloc` (Task 2).
5. Numbers such as `1e5` parse; `nan`, `inf` and text after the first line are rejected naming the line (Task 1).

## File Structure

- Create `backend/bench/dataset.hpp`, `backend/bench/dataset.cpp`: validation, conversion, sha256, listing, name checks. No HTTP.
- Create `backend/tests/test_dataset.cpp`, `backend/tests/test_kd_dataset.cpp`: unit tests (CHECK macro like `test_layout.cpp`).
- Modify `backend/CMakeLists.txt`: add `dataset.cpp` to `sqt_experiment`, two test executables.
- Modify `backend/bench/experiment.hpp` (`RunConfig`), `experiment.cpp` (`to_json`), `kd_compare.cpp` (allow csv).
- Modify `backend/server/main.cpp`: `--data` option, endpoints, `/api/kd` `dataset`.
- Modify `frontend/src/api/client.ts`; create `frontend/src/features/compare/kdPlan.ts` (+ test), `KdDataStep.tsx`; rewrite `KdRunner.tsx`; modify `kd.ts` (dataset as the entry's name).
- Docs: `docs/api.md`, `docs/architecture.md`, `docs/decisions.md`, `docs/plan.md`, `docs/datasets.md`.

---

### Task 1: Dataset validation and the stored form

**Files:**
- Create: `backend/bench/dataset.hpp`, `backend/bench/dataset.cpp`
- Test: `backend/tests/test_dataset.cpp`
- Modify: `backend/CMakeLists.txt` (add `bench/dataset.cpp` to `sqt_experiment`; add `sqt_dataset_tests` linking `sqt_experiment`, test name `dataset`)

**Interfaces:**
- Produces (namespace `sqt`):
  ```cpp
  struct DatasetReport {
    std::size_t lines = 0;       // data lines read (header, comments and blank lines excluded)
    std::size_t duplicates = 0;  // rows whose grid cell repeats an earlier row
    std::size_t distinct = 0;
    std::size_t max_n = 0;       // distinct / 2: a run needs n stored and n held-out points
    std::array<double, 2> lo{}, hi{};  // bounding box of the numbers in the file
    double extent = 0;           // longer side of the stored points' box, as a fraction of the domain
    std::string sha256;          // of the stored form
    std::size_t bytes = 0;       // size of the stored form
  };
  struct DatasetError : std::invalid_argument { using std::invalid_argument::invalid_argument; };
  // Reads CSV text, writes the stored form to `out`. Throws DatasetError with a message naming the line.
  DatasetReport import_csv(std::istream& in, std::ostream& out, std::size_t min_distinct = 2000);
  // Reads a stored-form file (the first line `# sqt-grid 4294967296`, then x,y per line) without converting it.
  DatasetReport describe_stored(const std::string& path);
  std::string sha256_hex(const std::string& bytes);
  ```
- Consumes: `kCoordMax` and the grid convention from `sqt/workload.hpp`.

- [ ] **Step 1: Write the failing tests** in `test_dataset.cpp` (build helper `import(text, min=5)` returning report and stored text):
  - `sha256_hex("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`.
  - Header line `x,y` first, then 10 rows: `distinct == 10`, `max_n == 5`, `lines == 10`; the stored text starts with `# sqt-grid 4294967296\n`.
  - CRLF endings, a leading UTF-8 BOM, blank lines, and tab-, space- and comma-separated rows all import to the same `distinct`.
  - `1e1,2.5e0` parses; a line `nan,1` throws `DatasetError` whose `what()` contains `line 3` (when it is the third line).
  - 3 columns on a line throws, message contains `3D`; a row with a different column count than the first throws and names its line.
  - A non-numeric field after the first line throws and names the line; a non-numeric first line is the header.
  - 4 distinct rows with `min_distinct = 5` throws, message contains `distinct`.
  - Duplicates: 12 lines with 2 repeats gives `duplicates == 2`, `distinct == 10`.
  - Aspect is kept: points spanning x 0..10 and y 0..5 give a stored x maximum near `4294967295` and a stored y maximum within 1 of half of that.
  - All points on a horizontal line (equal y) imports; all points identical throws.
  - A `# sqt-grid 4294967296` line in an upload is treated as a comment (the numbers are rescaled like any others).
  - Same input twice gives byte-identical output; with 20 rows the stored order differs from the input order.
  - `describe_stored` on the written file returns the same `distinct`, `sha256`, `max_n` as the import report.
  - Input over `kMaxUploadBytes` (200 MB; test with a small override parameter or a stream wrapper) throws containing `200 MB`. (Expose `constexpr std::size_t kMaxUploadBytes = 200u << 20;` in the header and let `import_csv` take it as an optional last parameter.)

- [ ] **Step 2:** Add the CMake targets, run `cmake --build $S/b2 --target sqt_dataset_tests` and confirm it fails to compile (no `dataset.hpp`).

- [ ] **Step 3: Implement `dataset.cpp`.** Approach: read lines, strip `\r` and a BOM on line 1, skip blank lines and lines starting with `#`; replace commas/tabs by spaces and read doubles with `std::strtod`-based parsing that rejects trailing text, `nan` and `inf`; a first data line whose first field is non-numeric is the header; fix the column count from the first data row (2 accepted, 3 rejected with "3D comes later", other counts rejected). Map to the grid with one scale `(2^32-1) / max(span_x, span_y)` anchored at the lows (zero span on one axis is fine, zero on both throws). Deduplicate on the integer cell keeping the first, then order rows by `splitmix64(original_index)` (as `scripts/prepare_geonames.py` does) so output is deterministic and a prefix is a random subset. `sha256_hex` is a plain FIPS 180-4 implementation (one function, about 40 lines).

- [ ] **Step 4:** Run `$S/b2/sqt_dataset_tests` and `ctest -R dataset`; expect all CHECKs pass, exit 0.

---

### Task 2: Storage, listing and the endpoints

**Files:**
- Modify: `backend/bench/dataset.hpp`, `dataset.cpp`, `backend/server/main.cpp`
- Test: `backend/tests/test_dataset.cpp` (extend)

**Interfaces:**
- Produces (in `dataset.hpp`):
  ```cpp
  struct DatasetInfo { std::string name; std::string source;  // "upload" | "preset"
                       std::string path; DatasetReport report; };
  // data/uploads/*.csv and data/*.csv, uploads first, sorted by name. Unreadable files are skipped.
  std::vector<DatasetInfo> list_datasets(const std::string& data_dir);
  // The stored file for `name`, which must be one of list_datasets(). Throws DatasetError("no such data set") otherwise.
  DatasetInfo find_dataset(const std::string& data_dir, const std::string& name);
  // Checks `name` ([A-Za-z0-9_.-]{1,64}, a ".csv" is appended when missing, no "..", not already present), imports `in`
  // into data_dir/uploads/<name>, writes nothing when the import fails. Returns the new DatasetInfo.
  DatasetInfo store_upload(const std::string& data_dir, const std::string& name, std::istream& in);
  ```
- Server: option `--data DIR` (default `data`); `GET /api/datasets` returns `{"datasets":[{name, source, rows, distinct, max_n, extent, sha256, bytes, lo, hi}]}`; `POST /api/datasets?name=<name>` takes the file as the raw body (not JSON), answers the same object, or 400 `{"error": "..."}`; `srv.set_payload_max_length(kMaxUploadBytes)`. A cache of `describe_stored` keyed by path and mtime avoids rereading big presets at every listing.

- [ ] **Step 1: Write failing tests** (temp directory under `std::filesystem::temp_directory_path()`): `store_upload` with a valid 3000-row text writes `uploads/mine.csv` and `list_datasets` then shows it as `source == "upload"` with `report.distinct == 3000`; a name without `.csv` gets it appended; names `../x`, `a/b`, `""`, a 65-character name each throw and leave `uploads/` without new files; storing the same name twice throws on the second; a failing import (3 columns) leaves no file; a CSV placed directly in `data_dir` is listed as `preset`; `find_dataset` of an unknown name throws.
- [ ] **Step 2:** Run to see them fail; implement `list_datasets`, `find_dataset`, `store_upload` in `dataset.cpp` (write to a temp name in `uploads/` and rename on success).
- [ ] **Step 3:** In `server/main.cpp` add the option, the two handlers (the POST reads `req.body` through an `std::istringstream` and reports `DatasetError` as 400; it uses the same lock and error mapping as `api`, written next to it since the body is not JSON), and the payload limit. Build `sqt_server`; with it running on port 18081 against a temp data dir, `curl -s localhost:18081/api/datasets` shows `{"datasets":[]}`, and `curl -s -X POST --data-binary @file 'localhost:18081/api/datasets?name=t'` shows the summary; a bad file shows the 400 message. (Do not touch the user's server on 8080.)
- [ ] **Step 4:** Run `ctest -R dataset`: pass.

---

### Task 3: Run the kd comparison on a file

**Files:**
- Modify: `backend/bench/experiment.hpp` (`RunConfig`: add `std::string dataset;` and `std::string dataset_sha256;`), `experiment.cpp` (`to_json`: for `dist == "csv"` add `"dataset"` and `"dataset_sha256"`), `kd_compare.cpp:267` (remove the csv rejection), `server/main.cpp` (`kd_comparison`)
- Test: `backend/tests/test_kd_dataset.cpp`; CMake: executable `sqt_kd_dataset_tests` linking `sqt_experiment`, test name `kd_dataset`

**Interfaces:**
- Consumes: `store_upload`, `find_dataset` (Task 2), `run_kd(const RunConfig&, int pin_cpu)` (existing).
- Produces: `POST /api/kd` accepts `"dataset": "<name>"` (instead of `dists`; exactly one of the two) and then runs one combination per query mode with `cfg.dist = "csv"`, `cfg.csv = path`, `cfg.dataset = name`, `cfg.dataset_sha256 = sha`. The result's `config` holds `dist: "csv"`, `dataset`, `dataset_sha256`.

- [ ] **Step 1: Write failing tests.** Make a 3000-point stored file with `import_csv` (a seeded generator inside the test). `run_kd` with `cfg.dist = "csv"`, `cfg.csv = file`, `n = 500`, `pcl = false`, `kd_leaf = 10`, `queries`/`sim_queries` small as `test_pcl_octree.cpp` or the CLI help allows: returns a non-empty JSON array of rows and does not throw. With `n = 1600` (needs 3200 distinct) it throws `std::invalid_argument`. `to_json` of that config contains `dataset`.
- [ ] **Step 2:** Run to see them fail (the csv rejection, and `dataset` missing).
- [ ] **Step 3:** Implement: the `RunConfig` fields, `to_json`, remove the throw (the existing `all.size() < 2 * n` check and message stay; make the message say "the data set has too few distinct points for this size" when `dist == "csv"`). In `kd_comparison`: when `dataset` is present, look it up with `find_dataset`, reject with `BadRequest("this data set allows at most N points per run")` when `n > report.max_n`, and run one combination per query mode. Update the `run_kd` comment in `experiment.hpp`.
- [ ] **Step 4:** Run the new test and the existing ones (`ctest` in `$S/b2`): pass. Run one real request through the temp server: `POST /api/kd` with `{"dataset":"t","n":500,"query_modes":["data"],"pcl":false,"kd_leaf":10}` returns a result document whose run config has `dataset`.

---

### Task 4: The stepped runner and the upload step

**Files:**
- Modify: `frontend/src/api/client.ts` (`RunConfig` gets `dataset?: string`; `DatasetInfo` type; `api.datasets()`, `api.uploadDataset(name, file)` using `fetch` with the raw file body and the same error handling as `call`)
- Create: `frontend/src/features/compare/kdPlan.ts`, `kdPlan.test.ts`, `KdDataStep.tsx`
- Modify: `frontend/src/features/compare/KdRunner.tsx`, `frontend/src/features/compare/kd.ts` (entry `dist` = `run.config.dataset ?? run.config.dist`), `kd.test.ts`

**Interfaces:**
- Produces in `kdPlan.ts`:
  ```ts
  export interface PlanInput { source: "generated" | "dataset"; sizes: number[]; dists: string[]; dataset?: { name: string; max_n: number };
    modes: string[]; seeds: number[]; leaves: number[]; pcl: boolean; depths: number[] }
  export interface PlanRun { n: number; dist: string; dataset?: string; mode: string; seed: number; leaf: number; depth: number }
  export function planRuns(p: PlanInput): PlanRun[];      // the product; a dataset source ignores dists and drops sizes above max_n; no PCL means depth 0 only
  export function clampSizes(sizes: number[], maxN: number): { kept: number[]; dropped: number[] };
  export function estimateSeconds(runs: PlanRun[]): number; // the existing SECONDS/SKEWED rule from KdRunner.tsx, moved here
  export function defaultRunName(now: Date): string;        // "kd run HH:MM:SS"
  ```
- `KdDataStep` props: `{ source, onSource, datasets: DatasetInfo[], dataset: string | undefined, onDataset, onUploaded(info), ... }`; shows the source switch (Generated / My data sets), for My data sets the dropdown with each file's summary (`rows`, `max_n`, bounding box, `extent`), an Upload button (file input; name defaults to the file's name), the error text from a rejected upload, and a warning line when `extent < 0.01` ("this data fills x% of the space; large boxes return almost all points and PCL may take minutes").
- Runner layout: a card with three numbered sections: 1 Data, 2 Trees (kd leaf chips, PCL switch, depth chips only when the switch is on), 3 Run (name field, Run button, the estimate note). A dataset source defaults the queries to "at stored points" only.

- [ ] **Step 1: Write failing Vitest tests** (`kdPlan.test.ts`): `planRuns` generated: 2 sizes x 2 dists x 2 modes x 1 seed x 1 leaf, no PCL -> 8 runs, all `depth 0`; with PCL and depths `[0, 8]` -> 16; dataset source with sizes `[1000, 5000]` and `max_n 2000` -> only 1000, and every run has `dataset` set and `dist "csv"`; `clampSizes([1000,5000],2000)` -> kept `[1000]`, dropped `[5000]`; `estimateSeconds` of one 100,000-point uniform run is 6 and of a 1,000,000-point clustered run with PCL is 300; `defaultRunName(new Date(2026,10,29,13,5,9))` is `kd run 13:05:09`. In `kd.test.ts`: a run whose config has `dataset: "taxi.csv"` makes an entry with `dist === "taxi.csv"`.
- [ ] **Step 2:** `cd frontend && npx vitest run src/features/compare` shows the failures.
- [ ] **Step 3:** Implement `kdPlan.ts`, the `kd.ts` change and the client functions; rewrite `KdRunner.tsx` on top of `planRuns` (the run loop, `onResult`/`onRan` and the one-request-per-combination behaviour stay; the label is `<name> seed N`, and the dataset runs send `dataset` and no `dists`); add `KdDataStep.tsx`. Use `Chips`, `AddSize`, `Row`, `Note` and theme colours only (no ad-hoc colours); load the list with `api.datasets()` on mount and after an upload.
- [ ] **Step 4:** Run `npx tsc --noEmit -p . && npx eslint src && npx vitest run && npm run build` in `frontend/`: all clean, tests pass.

---

### Task 5: Documents

**Files:** Modify `docs/api.md` (the two endpoints, the `dataset` field of `/api/kd`, the new config fields), `docs/architecture.md` (the `features/kd/`, `features/compare/` rows and a `bench/dataset` row), `docs/decisions.md` (entry 2026-11-29: uploads kept on the server, 2D only, no network access, one scale factor, uploads always rescaled), `docs/plan.md` (step 3 note: real data now runnable from the page), `docs/datasets.md` (a short section "Your own file": accepted format, what validation checks, the stored form), `AGENTS.md` (the kd comparison line in the layout rules only if it says csv is rejected).

- [ ] **Step 1:** Write each entry; the decision entry follows the template at the top of `docs/decisions.md` (date, what, why, evidence = the spec and plan files).
- [ ] **Step 2:** `make check-docs` passes (no new `results/` file is added; runs from the page are not saved).
- [ ] **Step 3:** Full check from the repo root with the scratchpad build: `ctest` in `$S/b2` and the frontend checks of Task 4. Finish the reply with: run `make build` and restart `make serve`; the page was not seen rendered.

---

## Self-review

- **Spec coverage:** sources (Task 4), upload and validation (1, 2), kept files and listing (2), no network (constraints; no task adds fetching), stepped runner (4), run recorded with name and sha256 (3), `run_kd` on files (3), API and docs (2, 5), decision entry (5), 3D rejection (1), generated path unchanged (3, 4). The spec says a `# sqt-grid` line in an upload keeps coordinates; the plan treats it as a comment for uploads (presets keep theirs) because a tiny-extent file makes the fraction-of-domain boxes return every point and PCL take minutes. This is a change to the spec's stored-form paragraph, to be recorded in the decision entry.
- **Types:** `DatasetReport`, `DatasetInfo`, `PlanRun`, `RunConfig.dataset` are used with the same names in Tasks 1 to 4.
- **Proportion:** about 4 times the spec's length, mostly test lists and signatures, no function bodies except the approach lines.
