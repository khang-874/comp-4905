# Skip quadtree cache explorer

A baseline skip quadtree (Eppstein, Goodrich, Sun, 2008) with tooling to study how it uses the CPU cache:

- every node access is traced and replayed through a cache simulator with adjustable block size B and cache
  size M, or through a model of the machine's own L1/L2/L3;
- real cache and TLB misses are measured with hardware counters;
- a website shows the structure in 3D, each access in memory and time, the memory layout, and miss curves as
  the tree grows.

## Requirements

Linux, a C++20 compiler, CMake 3.20+, Ninja, Node.js 20+ and npm. The first build downloads cpp-httplib and
nlohmann/json; `npm install` downloads three.js, Vite and TypeScript.

- Arch: `sudo pacman -S base-devel cmake ninja nodejs npm`
- Debian/Ubuntu: `sudo apt install build-essential cmake ninja-build nodejs npm`

Optional: `valgrind` (cross-checking the simulator) and `perf`.

## Run

```
make serve          # build everything, then open http://127.0.0.1:8080
make test           # tests
make bench          # benchmark sweep, writes results/<host>-<time>.json
```

## Using a second machine

Nothing is specific to one computer: cache sizes and CPU model are detected at start-up.

1. Clone the repository on the other machine and run `make bench` there. Each run writes one file to
   `results/`, stamped with that machine's host name, CPU and caches.
2. Bring the file back (commit it, or `scp other:comp-4905/results/*.json results/`).
3. Open the Compare variants tab. Files in `results/` are listed under Result sets; tick the ones to overlay. Series
   from different hosts are labelled with the host name.

To explore traces on the other machine from this one, run the server there and tunnel to it:

```
other$  make serve
here$   ssh -L 8080:localhost:8080 other     # then open http://localhost:8080
```

Hardware counters need Linux with `kernel.perf_event_paranoid` at 2 or lower. Without them the benchmark still
runs and reports the counters as unavailable; the simulator works everywhere.

## More

- `docs/architecture.md`: how the pieces fit, and how to add a tree variant
- `docs/measurement.md`: what each number means and how far to trust it
- `docs/api.md`: HTTP API and result-file format
- `docs/paper-notes.md`: the data structure and where this implementation differs from the paper
- `AGENTS.md`: rules for coding agents working in this repository
