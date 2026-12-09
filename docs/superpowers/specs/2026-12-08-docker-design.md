# Docker packaging: run and replicate on any machine

Status: implemented 2026-12-08, merged 2026-12-09. Where this differs, `docs/docker.md` and
`docs/decisions.md` (2026-12-08, Docker packaging) are current: the image keeps the toolchain, and the check
compares ideal-cache misses only.

## Intent and why

The supervisor and reviewers must be able to (1) open the site and (2) rerun the experiments themselves, on a
machine with only Docker, with one command each. Replication must be fair: same source, same compiler flags, same
pinned dependencies as the owner's runs.

## Goals

- `docker compose up --build` starts the site (server + built frontend) at http://127.0.0.1:8080.
- `docker compose run --rm bench [sqt_bench flags]` runs the benchmark with the same binary and writes
  `results/<host>-<time>.json` to the host's `results/`, where the site's "Compare variants" tab picks it up next to
  the owner's files.
- Hardware runs work too (`--mode hw`, `scripts/run_step5_hw.sh`-style sweeps) on a Linux host: the `bench` service
  gets `cap_add: [PERFMON]` (Docker's default seccomp profile blocks `perf_event_open`; fallback
  `--security-opt seccomp=unconfined`, to be verified on Docker 29.x before documenting). The counter code counts
  user-space events only, so host `perf_event_paranoid <= 2` suffices. The `site` service gets no capability.
  `docs/docker.md` says: run alone on a quiet machine, `performance` governor, Linux with a real CPU.
- The default `bench` command is a small sweep that finishes in minutes, so a first run shows that it works.
- Build is reproducible: base image pinned by digest, `npm ci` from `package-lock.json`, FetchContent tags as now.
- The image builds from a plain `git clone`; no registry, no outside push.

## Non-goals

- Hardware numbers identical to the owner's. They describe the reviewer's machine; what replicates is the pattern
  (which layout wins, the simulated-versus-measured gap), not absolute counts. Docker Desktop (Mac/Windows) runs in
  a VM where counters are usually unavailable: they stay `n/a`, never 0 (AGENTS.md).
- Publishing an image to GHCR / Docker Hub (a later, separate decision).
- Shipping `data/` (GeoNames, taxi: several hundred MB, git-ignored). Documented as an optional bind mount, with the
  existing `scripts/prepare_geonames.py` for making it.
- Dev workflow (`make web` hot reload) and `make e2e` stay outside Docker.

## Anti-goals

- A container whose numbers differ from `make bench` on the same machine (no `-march=native`, no extra flags,
  Release build as in the Makefile).
- A site that starts but is unreachable (server defaults to 127.0.0.1; inside the container it must bind 0.0.0.0).

## Approaches considered

1. One multi-stage image, `docker run` only. Simple, but long commands and the bench flags are the reviewer's burden.
2. **Chosen:** the same image plus `docker-compose.yml` with two services (`site`, `bench`). Short memorable commands,
   works from a clone, extra flags after the service name.
3. `make docker-*` wrappers only. Matches the Makefile but needs `make` on the reviewer's machine. May be added on
   top of 2 as thin aliases.

## Design

Files (new): `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `docs/docker.md` (reviewer-facing how-to).

- **Dockerfile, stage `build`**: pinned Debian/Ubuntu base with cmake, ninja, g++ (C++20), git, node + npm.
  Copy `backend/`, `frontend/`, `docs/` only if needed. `cmake -S backend -B build -G Ninja -DCMAKE_BUILD_TYPE=Release`,
  build; `npm ci && npm run build` in `frontend/`. Needs network at build time (FetchContent for json and httplib).
- **Stage `runtime`**: slim base; copy `sqt_server`, `sqt_bench`, `frontend/dist`, and the existing `results/`
  as the starting content (the compose volume overlays it). Run as a non-root user.
- **Entrypoint/default command**: `sqt_server --host 0.0.0.0 --port 8080 --static /app/frontend/dist --results /app/results
  --data /app/data`. `--max-mem-gb` stays at its default of 6.
- **Compose**: `site` publishes `127.0.0.1:8080:8080` (loopback only on the host; no exposure to the network) and
  mounts `./results:/app/results`; `bench` uses the same image and mounts, `profiles: [bench]` so `up` does not run
  it, command = small default sweep. Optional commented `./data:/app/data` mount.
- **Memory**: every bench run is capped (AGENTS.md, "Running long benchmarks"); the bench service sets `ulimit -v`
  (or `mem_limit`) and the docs repeat the box-size warning.
- **Verification of fairness**: a documented check that `docker compose run --rm bench` and `make bench` with the same
  flags give identical simulated miss counts; the trace fingerprint test runs in the build stage (`ctest`) so a
  broken image does not build.

## Decisions to record at implementation time

`docs/decisions.md` entry (date, what, why, evidence): Docker packaging; counters off in containers; no registry.
`docs/results-index.md` and `AGENTS.md` commands table updated for the new commands. `docs/api.md` unchanged.

## Left to the builder

Base image choice and digest; exact default sweep (aim: a few minutes, memory-capped); whether to run `ctest` in
the build stage (preferred) or a separate target; non-root uid and results-directory permissions on Linux hosts
(file ownership of `results/*.json` written by the container); `make docker-*` aliases.
