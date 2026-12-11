# HTTP API and result files

All bodies are JSON. Errors are `{"error": "..."}` with status 400 (bad request), 507 (the request needed more memory than the server's cap, see `--max-mem-gb`) or 500. The server holds one
tree at a time (the session) and handles one request at a time. Coordinates in requests and responses are in
[0, 1); internally they are scaled to the 2^32 grid.

`frontend/src/api/client.ts` has the same shapes as TypeScript types. Change both together.

## Common fields

Run configuration, used by build, op and sweep. All optional.

| Field | Default | Meaning |
|---|---|---|
| `dim` | 2 | point dimension, 2 or 3. 3 is accepted by `/api/sweep` (simulated runs and `breakdown` only: no `hardware`, `kd` or `churn`), by `/api/tree3` and by `/api/kd` (generated points or a 3D data set); `/api/build` and the rest are 2D. In 3D a node is bigger (an internal node of `compact32` and `tower32` is 64 bytes, a baseline node 104) |
| `n` | 100000 | number of points generated (duplicates are dropped by the tree), at most 10,000,000 |
| `dist` | `uniform` | `uniform`, `clustered`, `diagonal`, `nested`, `gaussian`, `exponential`, `grid`, `ring`, `zipf` |
| `alloc` | `malloc` | `malloc`, `arena`, `scatter` |
| `variant` | `baseline` | tree implementation: `baseline`, `compact`, `compact32`, `tower32`, `tombstone32` (listed by `/api/machine`; `tombstone32` rebuilds at 50% dead leaves in a sweep, the CLI's `--tomb-dead LIST` sets it). All but `baseline` need `alloc` `arena`. `/api/build` accepts `baseline`, `compact32` and `tower32`; `/api/sweep` takes a list as `variants` |
| `op` | `locate` | `locate`, `insert`, `erase`, `range` (box), `range_ball`, `range_critical` (the paper's ball query and its critical-square search; ball radius is half of `range_frac`), `nn` |
| `query_mode` | `uniform` | `uniform` (anywhere) or `data` (at stored points) |
| `seed` | 1 | seed for points, promotion coin flips and scatter order |
| `eps` | 0.1 | approximation factor for the range operations and `nn` |
| `range_frac` | 0.01 | side of a range query as a fraction of the domain |
| `queries` | 100000 | operations in a hardware run (the command line's default is 200000) |
| `sim_queries` | 20000 | operations in a simulated run |
| `warmup_frac` | 0.2 | share of the simulated operations (from the start) that only warm the cache; at least 0, below 1 |

Cache level: `{"name": "L1", "block": 64, "size": 49152, "assoc": 12}`; `assoc` 0 means fully associative.

## Endpoints

### `GET /api/machine`
Host, CPU, kernel, compiler, cores, `thp`, detected `caches` (closest first), `caches_detected`, and the lists
of valid `distributions`, `allocators`, `variants`, `operations`, plus `max_events`.

### `POST /api/build`
Body: run configuration. Replaces the session tree. `variant` may be `baseline`, `compact32` or `tower32` (the last two
need `alloc` `arena`; `tower32` is relaid out once after the build, as in the experiments). Returns `points`, `levels`, `nodes`, `node_bytes`,
`max_depth0`, `mean_depth0`, `build_ms`, `config`, `tree_version`.

### `GET /api/tree`
Every node, as parallel arrays: `id`, `level` (skip level), `k` (log2 of the cell side on the grid; 0 is a
leaf), `x`, `y` (cell corner), `addr` (memory address of that node), `size` (its bytes: `node_bytes` for an internal
node, `leaf_bytes` for a leaf), `parent`, `down` (node ids, -1 for none; the compact trees do not store `parent`, the
dump derives it). Also `variant`, `levels`, `node_bytes`, `leaf_bytes`, `coord_bits`, `tree_version`. In `compact32` and
`tower32` two internal nodes share a 64-byte line, so several rows have addresses in the same line; ids of leaves have
bit 31 set.

### `POST /api/tree3`
A small 3D tree and the path of one query, built from the request alone (no session; the Quadtree tab's tree is untouched).
Body: the run configuration with `n` at most 20,000, `variant` one of `baseline`, `compact32`, `tower32`, `op` one of
`locate`, `nn`, `range`, and optionally `point` (`[x, y, z]` in [0, 1); otherwise a random one, as `query_mode`
says). Returns the columns of `GET /api/tree` plus `z`, `variant` and `config`, and `query`: `type`, `point`,
`touched` (ids of the nodes it reads, first read first, each once), `reads` (every read in order), `lines` (64-byte
cache lines those reads lie in), and `found`, `nearest`, or `reported` and `box` (lo x, y, z, hi x, y, z) by operation.

### `POST /api/op`
Runs operations on the session tree with tracing on, replacing the previous trace. Body: run configuration
fields plus either `point: [x, y]` for a single operation or `count` (1 to 100000) and `op_seed`. Tracing stops
early once the trace exceeds `max_events`.

Returns:
- `ops`: one entry per operation: `type`, `point`, `first` (index of its first event), `count` (events), and
  the result: `found` (locate), `changed` (insert, erase), `reported` and `box` (range), `reported` and `radius` (range_ball, range_critical), `nearest` (nn);
- `requested`: operations asked for (compare with `ops.length`);
- `events`: parallel arrays `addr`, `node`, `op`, `size`, `level`, `access` (0 read, 1 write, 2 allocate,
  3 free);
- `tree_version` (changes after insert or erase; refetch `/api/tree`) and `tree` statistics.

### `POST /api/simulate`
Replays the current trace through a cache model, starting from an empty cache. Body is one of:
- `{"model": "machine"}`
- `{"model": "ideal", "B": 64, "M": 32768}`
- `{"model": "hierarchy", "levels": [cache level, ...]}`

Returns `levels`, `memory` (= number of levels), `served` (per event: index of the first level that held the
data, `memory` if none did, 255 for a free), `accesses`, `misses` (per level), and first-level misses grouped
three ways: `op_misses` / `op_accesses` (per operation), `by_skip_level`, `by_node` (`id`, `accesses`,
`misses`).

### `POST /api/sweep`
Runs fresh experiments for every combination of `ns`, `dists`, `allocs`, `variants` and `ops` (arrays; default to the
single values in the run configuration; at most 200 runs). Further fields: `Bs`, `Ms` (ideal-cache block and cache
sizes), `hardware` (also measure counters), `repeats` (default 3), `breakdown` (also record where the misses come
from, as `sqt_bench --mode breakdown`), `churn` (an array of update fractions, for example `[0, 0.1, 0.25, 0.5, 1, 2]`:
also measure locate misses after that many updates, as `sqt_bench --mode churn`; it is attached to the runs whose
operation is `locate`, so `ops` must include `locate`), `kd` (true: also run the nanoflann comparison of `/api/kd`, with `kd_leaf`, at each size and distribution of the `tower32` runs on `arena` memory; it is attached as `kd` to the `locate` run, or to the first operation when `locate` is not among them; the web page no longer sets it, the kd tab calls `/api/kd` instead), `label`, `save` (write to the results directory). Returns a
result document; `file` is set when saved. A variant other than `baseline` with an `alloc` other than `arena` is
rejected.

`dataset` (a file name from `GET /api/datasets`) replaces `dists`: every run uses that file (`config.dist` is `"csv"`, with `"dataset"` and
`"dataset_sha256"`), as for `/api/kd`. Every entry of `ns` must be at most the file's `max_n` (half its distinct points, since a run stores `n`
and holds out `n`), else 400. Giving both `dists` and `dataset` is a 400. The dimension is the file's; a `dim` that differs is a 400 (a 3D file is
never projected onto 2D), and a 3D file takes the 3D limits of a sweep (simulated and `breakdown` only).

### `POST /api/kd`
The kd-tree comparison of `sqt_bench --mode kd`: the `tower32` tree (built in one pass, arena memory) against nanoflann's
kd-tree at `n` points (at most 2,000,000), for every combination of `dists` and `query_modes` (`data` or `uniform`; at
most 8). `kd_leaf` (1 to 1000, default 10) is the kd-tree's leaf size; `pcl` (default true) adds the rows of PCL's octree (`structure` "pcl"; CLI `--pcl on|off`) and `pcl_depth` (0 to 16 on the server, 0 to 23 on the command line; default 0 = about `kd_leaf` points per leaf) is its depth (`--pcl-depth`; 1,000,000 points at depth 16 take 1.9 GB, at depth 23 3.2 GB); `overlay` (default true) keeps the tower32 tree's sorted arrays and update overlay, false drops them (CLI `--overlay on|off`; also used by `--mode mixed`); `shortcut` (default true) is the same switch under its other name (the whole-cell shortcut; the arrays are kept only if `overlay` and `shortcut` are both true; CLI `--shortcut on|off`); `seed`, `label` and `save` as for a sweep. Returns
a result document with one run per combination, each `{ "config": ..., "kd": ... }` (the `kd` section is described
under Result files). The run is not pinned to a CPU, so it is noisier than the command line's `--pin`; the server
does nothing else while it runs (about 6 s per combination at 100,000 points, 35 s at 1,000,000).

`dataset` (a file name from `GET /api/datasets`) replaces `dists`: the comparison runs on that file instead of a generated
distribution, once per entry of `query_modes`. The first `n` distinct rows are the stored points and the next `n` are held
out for the update rows, so `n` is at most the file's `max_n` (half its distinct points), else 400. Giving both `dists`
and `dataset` is a 400. `dim` (2 or 3, default 2) applies to generated points; with a data set the dimension is the file's, and a `dim` that
differs is a 400 (a 3D file is never projected onto 2D, and a 2D file is not lifted). In 3D the three trees are the same
(nanoflann with 3 coordinates, PCL's octree with real z, the tower32 quadtree), the box `depth` is the geometric mean of the width and
height, and the quadtree has no whole-cell shortcut (it exists for `D = 2` only), so its large-box times are slower than in 2D. The run's `config` then has `"dist": "csv"`, `"dataset"` (the name) and `"dataset_sha256"`.

### `GET /api/datasets`, `POST /api/datasets?name=<name>`
The point files the server holds: uploads in `data/uploads/`, and presets: the `*.csv` in the data folder (`--data DIR`, default
`data`) and in each of its immediate subdirectories other than `uploads` (the prepare scripts write `data/geonames/geonames-2m.csv` and
`data/nyctaxi/nyctaxi-2m.csv`). A name is the bare file name; files must be in the stored form (`# sqt-grid` line) to be listed. `GET` returns `{ "datasets": [ ... ] }`; each entry has `name`, `source` ("upload" or "preset"),
`rows`, `distinct`, `duplicates`, `max_n`, `extent` (the longest side of the data's box as a fraction of the domain), `sha256`
and `bytes` of the stored file, `dim` (2 or 3, the number of columns) and `lo`, `hi` (its bounding box, one number per axis).

`POST` uploads a file: the body is the file itself (not JSON; send it as `text/csv`, since the form type is read as form
fields and refused), `name` is the name to keep it under (1 to 64 letters, digits, `.`, `_`, `-`, not starting with a dot;
`.csv` is added). Accepted: CSV text with comma, space or tab separators, an optional header line, two numeric columns
(x, y) or three (x, y, z; the first line of data says which, and every line must match), at least 2,000 distinct points, at most 200 MB. The server removes repeated points, shuffles the rows with a fixed
seed, maps the coordinates onto the 2^32 grid with one scale for all axes, and writes the stored form (`# sqt-grid
4294967296`, then `x,y` or `x,y,z` per line). Answers with the same object as `GET`, except that it describes the import: `rows` is the data lines read, `duplicates` the repeated points dropped (`rows - duplicates = distinct`), and `lo`, `hi` are the bounding box in the file's own units (a later `GET` shows grid units). The stored name (with `.csv`) is at most 64 characters, so a stem of at most 60. Or 400 `{ "error": ... }` naming the first bad
line, or the name taken (a name is never overwritten). A line with another column count than the first is refused, naming the line.

### `GET /api/results`, `GET /api/results/<name>.json`
List and read saved result documents.

## Result files

Written by `sqt_bench` and by sweeps with `save`. Name: `<host>-<timestamp>.json`.

```
{
  "schema": 1,
  "label": "...",
  "created": "2026-10-12T15:41:40",
  "machine": { host, cpu, kernel, compiler, cores, thp, caches, caches_detected },
  "runs": [
    {
      "config": { run configuration },
      "sim": {
        "tree": { points, levels, nodes, node_bytes, max_depth0, mean_depth0 },
        "ops": 20000, "warmup_ops": 4000,
        "models": [
          { "name": "machine", "levels": [...], "miss_per_op": [L1, L2, L3], "access_per_op": 64.1 },
          { "name": "ideal B=64 M=32768", "levels": [...], "miss_per_op": [x], "access_per_op": 64.1 }
        ]
      },
      "hw": {
        "ops": 200000, "repeats": 5, "pinned_cpu": 0,
        "ns_per_op": 741.0, "ns_per_op_runs": [...],
        "counters": {
          "L1d-load-misses": { "per_op": 40.5, "runs": [...], "min_running": 1.0 },
          "dTLB-load-misses": null
        },
        "error": "only when no counter could be opened"
      },
      "breakdown": {
        "variant": "baseline", "model": "machine", "cache_levels": ["L1", "L2", "L3"],
        "ops": 16000, "skip_levels": 19, "nodes": 324941, "node_bytes": 64, "leaf_bytes": 64,
        "total": { "events": 82.2, "misses": [20.75, 12.47, 4.79] },
        "by_skip_level": [ { "level": 0, "events": 5.18, "misses": [...] }, ... ],
        "by_kind": { "internal": { "events": ..., "misses": [...] }, "leaf": { ... } },
        "by_bytes": [ { "bytes": 16, "events": ..., "misses": [...] }, ... ],
        "distinct_nodes": 36.4, "distinct_blocks": 36.4
      },
      "churn": {
        "tree": { ... },
        "points": [
          { "updates": 0, "fraction": 0.0, "ops": 16000,
            "models": [ { "name": "machine", "levels": [...], "miss_per_op": [9.1, 4.8, 1.7] }, ... ] },
          { "updates": 200000, "fraction": 2.0, "relayout": true, "relayout_ms": 140, "ops": 16000, "models": [...] }
        ]
      },
      "layout": {
        "tree": { ... }, "ops": 20000, "warmup_ops": 4000,
        "layouts": [
          { "order": "tower-veb", "leaf_bytes": 16, "node_bytes": 32, "bytes": 7190000, "distinct_blocks": 24.0,
            "models": [ { "name": "machine", "levels": [...], "miss_per_op": [12.93, 7.18, 2.35] }, ... ] }
        ]
      }
    }
  ]
}
```

Three more sections are written by `sqt_bench` only (not by the server's sweeps) and drawn on the Compare variants tab:

```json
"kd": { "n": 100000, "dim": 3 (absent in 2D), "kd_leaf": 20, "pcl": true, "pcl_depth": 6, "pinned_cpu": 3, "overlay": true, "shortcut": true,
        "rows": [ { "group": "box", "what": "box side 0.1, aspect 1", "structure": "sqt" | "kd" | "pcl",
                    "detail": "eps 0.0", "ns_per_op": 32537, "results_per_op": 71555, "mismatch": 0 }, ... ] },
"mixed": { "n": 100000, "pinned_cpu": 3,
           "rows": [ { "what": "box side 0.100", "updates_per_query": 10, "rebuild_every": 1000, "rounds": 2000,
                       "rebuilds": 20, "results_per_query": 72426, "ns_per_round": 517029, "update_ns_per_round": 25627,
                       "query_ns": 261701, "rebuild_ns_per_round": 229701 }, ... ] },
"app": { "n": 100000, "kd_leaf": 20, "pinned_cpu": 0, "source": "csv", "heat_grid": 32,
         "window_aspect": 1.78, "move_radius_frac": 0.0002,
         "rows": [ { "group": "window", "what": "map window, about 1000 points", "structure": "sqt" | "kd",
                     "detail": "eps 0, listing", "ns_per_op": 8726, "results_per_op": 873.5, "queries": 2000,
                     "L1d-load-misses": null, "LLC-load-misses": null, "side_frac": 0.0011, "mismatch": 0 }, ... ] }
```

`kd` is `--mode kd`, `/api/kd`, or a sweep with `kd` (nanoflann against the skip quadtree; `kd_leaf` is its leaf size, `--kd-leaf`, absent in files made
before the option existed, where it is 10; `shortcut` is the same switch as `overlay` (`--shortcut on|off`), absent in older files; `overlay` is false when the sorted arrays were off, absent (on) in older files; `group` is build, locate, nn, box, ball, update, "update split" or "after updates"; the "update split" rows are erase, insert and "locate victims", each ns per operation with the clock cost taken off, `queries` = n),
`mixed` is `--mode mixed` (rounds of erase-insert pairs and one listing box query; `rebuild_every` 0 is never).

With `--variant tombstone32` (`--tomb-dead LIST`, a fraction of dead leaves or `never`, default `0.5`) both sections get extra rows and the run
config gets `"tomb_dead": [0.5, ...]` (negative = never): in `kd`, rows with `"structure": "sqt tombstone"` and a
`dead_threshold` (the update rows also carry `rebuilds`, `dead_leaves`, `live` and `nodes`; "update split" erase rows include the
rebuilds) for the groups "update", "update split" and "after updates" (nearest neighbour and listing boxes after 10%, 50% and
all n erase-insert pairs; the rows named without "after k% of n pairs" are the n-pair state the existing rows use), plus rows
of structure `sqt` and detail "tower32, same updates" for the same checkpoints; in `mixed`, rows with `"structure": "tombstone32"`,
`dead_threshold`, `rebuild_every` 0, `rebuilds` (the tree's own), `dead_leaves` at the end, and `query_ns_last_tenth` (query time over the last tenth of
the rounds), running n pairs (at most 200,000, at least 50 rounds) per row, `rebuild_ns_per_round` 0 because the rebuild is inside the erase that
triggers it (it is part of `update_ns_per_round`). Rows without `structure` are the tower32 rows as before. The `sim`, `hw`, `breakdown`, `churn`
and `layout` sections work on `tombstone32` as on its siblings (a fresh tree has no dead leaves; churn shows the effect of the updates).
The kd tab and the mixed chart read these rows (`frontend/src/features/compare/kd.ts`).

`app` is `--mode app` (docs/datasets.md): the tower32 tree against nanoflann on two applications over one point set,
usually a real one given with `--csv`. Rows have the same fields as `kd` rows (`queries` is how many queries each
figure is the median ns of; a heat-map query is one whole map). `group` is "nn join", "eps-neighbourhood", "window",
"heat map", "moves" or "after moves"; `side_frac` / `radius_frac` is the window side or ball radius found for the
result-count target (a fraction of the domain); `cells` is the number of cells of a heat map. Rows named "rebuild from
the live points" report milliseconds as `ns_per_op` x 1e-6, like the build rows of `kd`. The section is not served by
a web endpoint. `walk`
(`--mode walk`) holds per-result time, cycles, instructions and branch misses of range queries. Times are wall
time per operation on an untraced Release build. `profile` (`--mode profile`, not served by a web endpoint) holds
`n`, `pinned_cpu`, `kd_leaf`, `skip_levels`, `level0_max_depth`, `level0_mean_depth` and `rows`; a row has `what`
("locate" or "nn"), `structure` ("sqt" or "kd"), `queries`, `found`, `ns_per_op` and per query `cycles`,
`instructions`, `ipc`, `branch-misses`, `L1d-load-misses`, `dTLB-load-misses`, `LLC-load-misses`, each null when
the counter could not be read.

`sim` or `hw` is absent when that mode was not run; `breakdown` is present only for `sqt_bench --mode breakdown`
`churn` only for `--mode churn` (and sweeps with `churn`), and `layout` only for `--mode layout` (misses of the recorded trace when the nodes are re-placed in each listed
order and node size; `distinct_blocks` uses the first model's first block size)
(figures are per counted operation; `misses[i]` is the number of accesses that missed cache level `i`, each access
counted once even when it straddles two blocks). A `null` counter was unavailable. `docs/measurement.md`
explains every number.
