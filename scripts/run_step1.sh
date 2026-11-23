#!/usr/bin/env bash
# Step 1 of docs/plan.md: erase and insert timed apart, locate-only over the same victims, with the sorted-points
# overlay on and off, for our tree (tower32) and nanoflann. Writes results/<host>-<time>.json, one file per run, with
# labels "step1 overlay on seed 1" and so on (the seed last, so the Compare tab groups the seeds of a set). Run it
# alone on a quiet machine. Hardware counters are n/a where perf_event_paranoid forbids them. Long: about an hour.
#
# usage: scripts/run_step1.sh [CPU]      CPU to pin to (default 2; -1 for no pinning)
#        environment: SEEDS="1 2 3", SIZES="100000 1000000", DISTS="uniform clustered", OUT=results
set -euo pipefail
cd "$(dirname "$0")/.."
CPU="${1:-2}"
SEEDS="${SEEDS:-1 2 3}"
SIZES="${SIZES:-100000 1000000}"
DISTS="${DISTS:-uniform clustered}"
OUT="${OUT:-results}"
PREFIX="${PREFIX:-}"  # label prefix, e.g. "rerun " (scripts/run_rerun_clustered.sh)
BIN=build/sqt_bench
[ -x "$BIN" ] || { echo "run make build first" >&2; exit 1; }
RUN=("$BIN")
if [ "$CPU" -ge 0 ] && command -v taskset >/dev/null; then RUN=(taskset -c "$CPU" "$BIN"); fi
for n in $SIZES; do
  for dist in $DISTS; do
    for overlay in on off; do
      for seed in $SEEDS; do
        echo "== n=$n dist=$dist overlay=$overlay seed=$seed"
        "${RUN[@]}" --mode kd --variant tower32 --alloc arena --n "$n" --dist "$dist" --query-mode data \
          --kd-leaf 20 --overlay "$overlay" --pin "$CPU" --seed "$seed" \
          --label "${PREFIX:-}step1 overlay $overlay seed $seed" --out "$OUT"
      done
    done
  done
done
