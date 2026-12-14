# Skip quadtree cache explorer

COMP 4905 honours project: making the skip quadtree (Eppstein, Goodrich, Sun, 2008) cache-efficient, and measuring
whether it pays. The repository holds the paper's structure, four cache-minded variants of it, the tooling to see how
each uses the cache, and a comparison with a kd-tree and an octree.

- **Tree variants** (`backend/core/include/sqt/`): `baseline` (the paper's structure, 64-byte pointer nodes),
  `compact` (tagged 32-bit references, 16-byte leaves), `compact32` (32-byte nodes), `tower32` (each cell's copies on
  all skip levels stored together, plus a whole-cell shortcut for range queries) and `tombstone32` (a lazy erase).
- **Measurement:** every node access is traced and replayed through a cache simulator (ideal cache with block size B
  and cache size M, or a model of the machine's L1/L2/L3); real cache and TLB misses come from hardware counters on
  an untraced build; a what-if tool estimates layouts that were never built.
- **Comparison:** tower32 against nanoflann's kd-tree and PCL's octree, on nine generated distributions and two real
  point sets (GeoNames, NYC taxi), in 2D and 3D, or on a CSV file you upload.
- **Website** (five tabs): the quadtree and a query through its skip levels, a small 3D octree, the memory layout of
  baseline against tower32 cache line by cache line, miss and time curves of the variants, and the library comparison.

**Where to read the results:** the report, `paper/report.tex` (build it with `make paper-report`, output
`paper/out/report.pdf`; `make paper` builds the same text in IEEE format), then `docs/findings.md` (every measurement
with its command) and `docs/decisions.md` (every choice and why).

## Requirements

Linux, a C++20 compiler, CMake 3.20+, Ninja, Node.js 20+ and npm. The first build downloads cpp-httplib and
nlohmann/json; `npm install` downloads three.js, Vite and TypeScript. nanoflann (an upstream snapshot taken after
release 2.0.1, not the tagged release) and the PCL octree headers (1.14.1) are vendored in `backend/third_party/`.

- Arch: `sudo pacman -S base-devel cmake ninja nodejs npm`
- Debian/Ubuntu: `sudo apt install build-essential cmake ninja-build nodejs npm`

Optional: `valgrind` (cross-checking the simulator), `perf`, and TeX Live with `latexmk` (building the paper).

## Data

The generated point sets need nothing. The two real sets (GeoNames, NYC taxi) are not in the repository (several
hundred MB); `scripts/docker_data.sh all` (needs Python 3 and network) or `docker compose run --rm data all` downloads
and converts them into `data/` and checks them against the hashes in `docs/datasets.md`.

## Run

```
make serve          # build everything, then open http://127.0.0.1:8080
make test           # tests
make bench          # benchmark sweep, writes results/<host>-<time>.json
```

## Docker

Only Docker is needed to see the site, run the benchmarks and check that the simulated numbers match. Run
`docker compose up --build`, then open http://127.0.0.1:8080 (`SQT_PORT=18080` in front if 8080 is taken). See
`docs/docker.md`.

## Using a second machine

Nothing is specific to one computer: cache sizes and CPU model are detected at start-up.

1. Clone the repository on the other machine and run `make bench` there. Each run writes one file to
   `results/`, stamped with that machine's host name, CPU and caches.
2. Bring the file back (commit it, or `scp other:comp-4905/results/*.json results/`).
3. Open the Compare variants tab. Files in `results/` are listed under Result sets; tick the ones to overlay. Series
   from different hosts are labelled with the host name.

To see the paper's comparisons on a fresh clone without choosing settings, press **Paper settings (quick)** in the
Compare variants tab (the five variants, locate/insert/erase/range/nn, uniform and clustered, 10,000 to 100,000 points)
or in the Compare with libraries tab (tower32 against nanoflann and PCL's octree, 100,000 points, leaf size 20, PCL
depth automatic). It ticks the report's choices on the form, and **Run sweep** / **Run comparison** runs them; the
values are in `frontend/src/features/compare/paperPresets.ts`. These runs are smaller than the paper's and are not saved
to `results/`; the full runs are the `scripts/run_*.sh` scripts.

To explore traces on the other machine from this one, run the server there and tunnel to it:

```
other$  make serve
here$   ssh -L 8080:localhost:8080 other     # then open http://localhost:8080
```

Hardware counters need Linux with `kernel.perf_event_paranoid` at 2 or lower. Without them the benchmark still
runs and reports the counters as unavailable; the simulator works everywhere.

## More

- `paper/`: the report (`report.tex`, Honours Project format; `main.tex`, IEEE format); start here
- `docs/report-draft.md`: the earlier Markdown draft the paper started from (not kept up to date)
- `docs/findings.md`: every measurement, with its command, result files and what it does not show
- `docs/decisions.md`: every choice between alternatives, with the reason and the evidence
- `docs/plan.md`: what is done and what is open
- `docs/cache-analysis.md`: the proved cache bound of the tower layout, and why a van Emde Boas order does not help
- `docs/shortcut.md`: the whole-cell shortcut, how it was found and its limits
- `docs/architecture.md`: how the pieces fit, and how to add a tree variant
- `docs/measurement.md`: what each number means and how far to trust it
- `docs/docker.md`: running the site, benchmarks and the replication check in Docker
- `docs/api.md`: HTTP API and result-file format
- `docs/datasets.md`: the real point sets and uploading your own
- `docs/paper-notes.md`: the data structure and where this implementation differs from the paper
- `docs/results-index.md`: which findings section reads each family of result files
- `AGENTS.md`: rules for coding agents working in this repository
