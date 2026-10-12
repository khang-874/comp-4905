# Architecture

```
            +-------------------- backend (C++) ---------------------+
            |                                                         |
 workload ->|  SkipQuadtree<D, Tracer> --events--> cache simulator    |
            |        |  (NullTracer)                                  |      JSON       +-- frontend (TS) --+
            |        +------------------> hardware counters           | <-- /api/* --> | api -> store -> views |
            |                                                         |                +--------------------+
            |  bench/experiment: one run = build, operate, measure    |
            |  sqt_bench (CLI) and sqt_server (HTTP) both call it     |--> results/*.json
            +---------------------------------------------------------+
```

## Backend

| Directory | Contents |
|---|---|
| `core/include/sqt/point.hpp` | integer grid geometry: points, cells, boxes |
| `core/include/sqt/skip_quadtree.hpp` | the baseline tree |
| `core/include/sqt/tracer.hpp` | `NullTracer` (no-op) and `RecordingTracer` (event list) |
| `core/include/sqt/allocator.hpp` | where nodes go in memory: `malloc`, `arena`, `scatter` |
| `core/include/sqt/workload.hpp` | point distributions and query generators |
| `sim/` | trace-driven cache simulator |
| `hw/` | machine detection from sysfs, `perf_event_open` counters |
| `bench/experiment.*` | runs one experiment, simulated or on hardware; result-file format |
| `bench/main.cpp` | `sqt_bench`, sweeps over n, distribution, allocator, operation |
| `server/main.cpp` | `sqt_server`, the API in `api.md` plus static files |

Two instantiations of the tree matter:

- `SkipQuadtree<2, RecordingTracer>` records an event for every node field touched. The simulator replays the
  events. Used for everything shown in the Explore tab and for simulated miss counts.
- `SkipQuadtree<2, NullTracer>` has no tracing code at all after inlining. Used for hardware counters and
  timing.

The allocator is chosen at run time through the `NodeAllocator` interface, because node placement is the main
thing a cache-aware variant changes:

- `malloc`: the system allocator. With glibc, 64-byte nodes end up 80 bytes apart at 16-byte alignment, so most
  straddle two cache lines.
- `arena`: 64-byte aligned slots handed out in address order, so memory order equals allocation order.
- `scatter`: the same slots handed out in random order, a model of a heavily fragmented heap.

Arena chunks opt out of transparent huge pages so TLB behaviour does not change with tree size.

## Frontend

`src/api/client.ts` is the only file that calls the backend and holds the response types. `src/state/store.ts`
holds the current tree, trace, simulation and selection, and a small publish/subscribe (`tree`, `trace`, `sim`,
`select`). Each view subscribes and redraws:

| View | Shows |
|---|---|
| `controls.ts` | sidebar; makes all Explore-tab requests |
| `structure3d.ts` | three.js: one plane per skip level, cells as squares, misses as colour, the selected operation as a path |
| `addressTime.ts` | every access: time against memory position, coloured by the cache level that served it |
| `memoryMap.ts` | every cache block holding part of the tree, in address order |
| `missCurves.ts` | sweeps and saved result files as line charts against n |

In development Vite serves the frontend and proxies `/api` to the backend (`SQT_BACKEND` overrides the
address). In `make serve` the backend serves the built files itself.

## Adding a variant

A new tree (for example one with a van Emde Boas style layout) should be comparable without touching the
simulator or the views:

1. Put it in `core/include/sqt/` as a class template on `D` and `Tracer` with the same public operations:
   `contains`, `insert`, `erase`, `approx_range`, `approx_nn`, `size`, `check_invariants`.
2. Report every memory access on those paths with `tracer.touch(address, bytes, node_id, level, access)` and
   bracket each operation with `tracer.begin(op)` / `tracer.end()`.
3. Add a `variant` field to `RunConfig` and make `build`/`run_one` in `bench/experiment.*` choose the type.
   `experiment.cpp` is currently written against `SkipQuadtree` directly; turning its two run functions into
   templates over the tree type is the intended first step.
4. Run the existing tests against the new type (the test's `run` function is already a template over the
   tracer; add the tree type).
5. Expose the choice in `/api/build` and the sidebar. The tree dump (`/api/tree`) assumes one address per node;
   a layout that packs several logical nodes into a block should report each logical node with its own address.
