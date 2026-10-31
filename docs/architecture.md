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

The `NullTracer` claim is an optimisation, not a language guarantee. The tracer is a template parameter so the
compiler can see that `NullTracer::touch` is empty, inline it and drop it together with the address arithmetic
in `rd`/`wr`. Checked once by compiling `contains()` with GCC 16.2.1 at `-O2` (the Release flags): the
`NullTracer` version had 95 instructions and no calls other than the stack-protector check; the
`RecordingTracer` version had 968 and called `operator new`, `memcpy` and `operator delete` from the vector.
Only `contains()` was inspected. A Debug build (`-O0`), another compiler or another version may keep the calls,
which is one more reason hardware numbers come only from Release builds. Re-check this after a compiler upgrade
or a change to `tracer.hpp`.

The allocator is chosen at run time through the `NodeAllocator` interface, because node placement is the main
thing a cache-aware variant changes:

- `malloc`: the system allocator. With glibc, 64-byte nodes end up 80 bytes apart at 16-byte alignment, so most
  straddle two cache lines.
- `arena`: 64-byte aligned slots handed out in address order, so memory order equals allocation order.
- `scatter`: the same slots handed out in random order, a model of a heavily fragmented heap.

Arena chunks opt out of transparent huge pages so TLB behaviour does not change with tree size.

## Frontend

React with TypeScript, built by Vite. Tailwind and shadcn/ui (`src/components/ui`, generated) provide the
interface, Zustand the shared state, React Three Fiber the 3D view, Recharts the line charts.

`src/api/client.ts` is the only file that calls the backend and holds the response types.
`src/state/store.ts` is a Zustand store with the current machine, tree, trace, simulation, selection and the
sidebar's form values. Its actions (`buildTree`, `run`, `simulate`, `selectOp`, `setStep`) make every
Explore-tab request. Components subscribe with selectors and re-render only when the part they read changes.

| Component | Shows |
|---|---|
| `features/explore/sidebar/` | build, operations, cache model and inspection controls with their statistics |
| `features/explore/structure/` | Structure view (hidden by default; the toolbar button next to the right-panel button shows it): one skip level at a time as a flat quadtree on a canvas, a build replay (sparsest level first), a strip of level pictures, the quadtree of the shown level as a node diagram or list (dropdown); misses as colour, the selected operation as a path |
| `features/explore/structure3d/` | The earlier 3D view (one plane per skip level). Not mounted; kept for future 3D point-cloud work |
| `features/explore/AddressTime.tsx` | every access: time against memory position, coloured by the cache level that served it |
| `features/explore/MemoryMap.tsx` | heat map of every cache block holding part of the tree, in address order, coloured by misses; scroll to zoom, drag to pan, double-click to fit. Above Address over time in the right column |
| `features/curves/` | sweeps and saved result files as line charts against n |

Two rules keep large traces fast:

- Events and nodes are never rendered as React elements. The two scatter views draw on a `<canvas>` in an
  effect; the 3D view fills one `LineSegments` and one `Points` buffer per skip level and recolours them in
  place when the simulation changes. The 3D canvas renders on demand, not every frame.
- Work over events or nodes is a pure function in a `.ts` file beside its component (`addressTime.ts`,
  `memoryMap.ts`, `structure/layout.ts`, `curves/metrics.ts`), memoised on its real inputs and covered by
  a Vitest test.

**Memory map.** The blocks that hold the tree are numbered in address order (gaps in the address space are
skipped) and placed on a grid of fixed width W blocks: block j is at column `j mod W`, row `j div W`. W is a power
of two chosen from the number of blocks and the panel's shape (`rowWidth`), and it does not change while zooming,
so zooming only scales the picture and nothing moves relative to anything else. An earlier version re-wrapped the
rows to fit the panel at every zoom step, which made the picture swim.

- Below one pixel per block, a square of t × t blocks shares one cell (t is a power of two, so cells stay between
  1 and 2 px) and the cell's colour is the **sum** of the misses in it. A sum shows where the cost is; an average
  would hide one hot block among many cold ones.
- From one pixel per block up there is one cell per block, and cells only grow as you zoom in, up to 32 px. The
  merged tiles are small enough to read as texture, so the cell size dropping back when a tile splits is not seen.
  The first version merged at 6 px and the resets were noticeable.
- Only the tiles on screen are drawn, so a large tree stays fast. Merged counts are recomputed only when t changes.
- W could be set to the number of cache sets, so that a column is a set and a hot column shows conflict misses;
  not done yet.

`src/lib/colors.ts` holds the chart, canvas and 3D colours; `src/index.css` maps the same palette onto the
shadcn theme variables.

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
