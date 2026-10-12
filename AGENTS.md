# Agent guide

## What this is

An honours project (COMP 4905) on making the skip quadtree cache-efficient. The repository holds a baseline
pointer-based skip quadtree and the tooling to see how it uses the cache: an access tracer, a cache simulator,
hardware counters, and a web visualizer. New cache-aware or cache-oblivious variants will be added next to the
baseline and compared with the same tooling.

Reference: Eppstein, Goodrich, Sun, "The Skip Quadtree: A Simple Dynamic Data Structure for Multidimensional
Data", IJCGA 18(1-2), 2008 (arXiv cs/0507049). Definitions and invariants are in `docs/paper-notes.md`.

## Commands

| Task | Command |
|---|---|
| Build backend | `make build` |
| All tests (C++ and frontend type check) | `make test` |
| Run the site at http://127.0.0.1:8080 | `make serve` |
| Frontend with hot reload (backend must be running) | `make web` |
| Benchmark sweep, writes `results/<host>-<time>.json` | `make bench ARGS='--op nn'` |
| Format C++ | `make fmt` |

`build/sqt_bench --help` lists every benchmark option.

## Layout and dependency rules

```
backend/core/include/sqt/  the data structure, tracer, allocators, workloads (header-only)
backend/sim/               cache simulator
backend/hw/                machine detection, perf_event_open counters
backend/bench/             experiment runner (shared library) and the sqt_bench CLI
backend/server/            HTTP API, serves frontend/dist
backend/tests/             tests
frontend/src/api/          typed client; the only code that calls the backend
frontend/src/state/        shared store
frontend/src/views/        one file per view
docs/                      architecture, API, measurement method, paper notes
results/                   benchmark result files, one per run, from any machine
```

- `core` includes nothing outside `core`. `sim` depends on `core` only for the trace format. `hw` knows nothing
  about trees.
- Only `bench/experiment.cpp` and `server/main.cpp` combine tree, simulator and counters.
- Benchmark logic lives in `bench/experiment.*` and is shared by the CLI and the server, so both report the
  same numbers. Do not duplicate it in the server.
- A change to an endpoint or to the result-file format means updating `docs/api.md` and
  `frontend/src/api/client.ts` in the same change.

## Rules for the tree

- After any change to `skip_quadtree.hpp`, `make test` must pass. The tests compare every operation with a
  brute-force set on all distributions and call `check_invariants()`; extend them when adding an operation.
- Every node field read or written on a traced path goes through the `rd`/`wr` helpers (or `get_*`/`set_*`).
  An untraced dereference makes the simulator undercount silently. `for_each_node` and `check_invariants` are
  deliberately untraced and must stay off operation paths.
- The code is generic in the dimension `D`; only `D = 2` is wired into bench, server and frontend. Keep new
  code free of 2D assumptions (the tests also run `D = 3`).
- Coordinates are integers on a 2^32 grid; a point is a cell of side 1. See `docs/paper-notes.md`.

## Rules for measurements

- Hardware numbers come only from the `NullTracer` instantiation in a Release build. Never report counters
  from a traced tree.
- A counter that could not be read is `null` / "n/a", never 0.
- Do not add `-march=native` or other machine-specific flags by default; results are compared across machines.
- Simulated and measured misses are different quantities; `docs/measurement.md` explains each number and the
  known gaps. Read it before interpreting or presenting results.
- Result files are data. Do not edit or delete files in `results/` unless asked.

## Adding a tree variant

See `docs/architecture.md`, "Adding a variant". In short: same public operations, same tracer calls, a name in
`RunConfig`, and the existing tests run against it.

## Conventions

- C++20, formatted with `.clang-format` (Google style, 120 columns).
- TypeScript in strict mode, no framework. Views read the store and subscribe to topics.
- Chart colours come from `frontend/src/colors.ts`; do not introduce ad-hoc colours.
- Do not commit unless asked.

## Not done yet

- `perf mem` import (per-load sampled addresses from real hardware). Needs `perf` installed; see
  `docs/measurement.md`.
- Vendor-specific events (for example L2 misses) through libpfm.
- 3D data in bench, server and frontend.
- The range and nearest-neighbour queries are simplified relative to the paper; see `docs/paper-notes.md`.
