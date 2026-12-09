# Running in Docker

A reviewer needs only Docker to see the site, run the benchmarks and check that the simulated numbers match the ones
in `results/`. The image is built from this repository; nothing is pulled from a registry except the base images.

## Prerequisites

- Docker with Compose v2 (`docker compose version`).
- A Linux host for hardware counters, with `kernel.perf_event_paranoid` at 2 or lower. (`scripts/run_step5_hw.sh`
  refuses paranoid 3 even though the container's `CAP_PERFMON` would work.) Without counters the benchmark still runs
  and reports them as n/a; the simulator works everywhere.
- About 2 GB of disk for the image.
- The first build needs the network (FetchContent, npm, apt) and takes several minutes. `ctest` runs inside the build
  (including `trace_fingerprint`), so a broken image does not build.
- After `git pull`, run `docker compose build` (or add `--build`): `docker compose run` reuses the image it already
  has, which would run the old code.

## Your user id

Files written to `results/` and `data/` get the id the image was built with, 1000 by default. If `id -u` is not
1000, prefix every command below with `SQT_UID=$(id -u) SQT_GID=$(id -g)` so the files belong to you. (The names are
`SQT_UID`, not `UID`: `UID` is read-only in bash.) A different id rebuilds the C++ once.

## Open the site

```
docker compose up --build        # then open http://127.0.0.1:8080
```

The port is bound to the loopback address only. If 8080 is taken (for example by `make serve`):

```
SQT_PORT=18080 docker compose up --build
```

## Run benchmarks

```
docker compose run --rm bench                      # default: a small simulated sweep, a few seconds
docker compose run --rm bench --help               # every sqt_bench option
docker compose run --rm bench --mode both --n 100000 --dist uniform --alloc arena --variant baseline,tower32 --op nn
```

The default sweep writes `results/sqt-docker-<time>.json` with the label "docker default sweep". Any flags you give
replace the default ones. `--mode hw` or `both` reads hardware counters; `bench` is the only service with
`CAP_PERFMON`. A counter that cannot be read is n/a (null), never 0, for example under Docker Desktop on Mac or
Windows or in a virtual machine.

To run a script, name it; any `scripts/*.sh` works, with the same memory cap:

```
docker compose run --rm bench scripts/run_step5_hw.sh
```

`scripts/compare_speed.sh` does not run in the container: it needs the git history.

Set `SQT_HOST=<machine>-docker` for runs you keep or share. The container's host name is `sqt-docker` on every machine,
and the site groups curves by host, so two machines would otherwise look like one:

```
SQT_HOST=mylaptop-docker docker compose run --rm bench --mode both ...
```

## Memory

Each `bench` command is capped at 8 GB of address space (`MEM_KB`, in KB):

```
docker compose run --rm -e MEM_KB=4000000 bench ...
```

A run over the cap stops with `std::bad_alloc` and a non-zero exit (134), and the other files are not lost. The
container also has `mem_limit: 10g` as a backstop. The simulator keeps the whole trace of a run in memory, and a range
box that returns many points makes it enormous. Size a box to the data, not to the domain: the side is a fraction of
the 2^32 domain, a city fills 0.2 percent of it, so the fraction that returns about 100 points on uniform data (0.001)
returns everything on the taxi set (use 1e-6 there). Do not restart a command that was killed for memory without
finding out why.

## Real data

```
docker compose run --rm data [geonames|nyctaxi|all]
```

This downloads about 420 MB (the GeoNames zip) and 127 MB (NYC taxi API slices) into `data/`, converts them to CSV
and checks sha256 and size against `docs/datasets.md`. A GeoNames mismatch is a warning (the dump changes daily); a
taxi mismatch is an error. An existing CSV is only checked; delete it to make it again. A script that needs a missing
CSV says which command to run.

Known issue: `sqt_bench --mode app --csv` (`scripts/run_step3.sh`, `scripts/run_step3b.sh`) currently fails with
"need 2 * n distinct points", on the host and in the image; see `docs/plan.md`.

## Check that your numbers are comparable

```
docker compose run --rm bench scripts/docker_check.sh results/khang-tran-pc-2026-11-22T23-41-12.json
```

This reruns the simulated runs of that file in the image and compares the results. Exit 0 means identical. The owner,
with a host build, runs `scripts/docker_check.sh` with no argument: a host sweep against the image.

- Compared, exactly: the ideal-cache misses (they depend only on the code and the seed).
- Not compared: the machine model (set-associative L1, L2, L3 from the detected caches). Its L2 misses vary between
  runs even on one host, because ASLR moves the arena; see `docs/measurement.md`, "Comparing machines".
- Skipped: `malloc` runs (they depend on the C library) and `csv` runs (the data is not in the image). A run that
  fails, for example over the memory cap, is printed as FAILED and the check exits 1.

## What replicates and what does not

- The image uses the same compiler (Ubuntu 26.04, g++ 15.2) and flags as the owner's machine (`-O2 -g`, no
  `-march=native`). Simulated ideal-cache misses come out identical.
- Hardware counters describe your machine. Compare patterns (which layout wins, the gap between simulated and
  measured misses), not absolute counts. Run alone on a quiet machine with the CPU governor set to `performance`.
- Under a restricted cpuset `--pin` silently does nothing, while the result still says `pinned_cpu` 0.
  `scripts/run_step5_hw.sh` pins with `taskset` to the CPU given as its argument (default 2) and stops if that CPU is
  not in the cpuset: pass one that is (`docker compose run --rm bench scripts/run_step5_hw.sh 3`).
- ARM hosts build natively; cache sizes and counters differ.
- Docker Desktop (a virtual machine): counters are n/a.

## Files

- `Dockerfile`, `docker-compose.yml`, `.dockerignore`
- `scripts/docker_bench.sh` (entrypoint of `bench`: memory cap, then `sqt_bench` or a script), `scripts/docker_data.sh`
  (entrypoint of `data`), `scripts/docker_check.sh` and `scripts/sim_check.py` (the check above)
- `data/README.md` (keeps `data/` owned by you, not created by Docker as root)

The image keeps `/app` as a mirror of the repository, with the compiler and `make`, because every `scripts/run_*.sh`
runs `make build` first; with the toolchain present that is a no-op and the scripts run unchanged.
