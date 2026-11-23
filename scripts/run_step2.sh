#!/usr/bin/env bash
# Step 2 of docs/plan.md: is the large-range-query win the whole-cell shortcut or the layout?
# Runs the kd comparison (tower32 against nanoflann) with the shortcut on and off, the walk profile (which adds a box as
# wide as the domain), and the simulated misses of range queries. Writes one results/*.json per run; label prefix "step2".
# Run it serially on a quiet machine, ideally the PC, after `make build`. Hardware counters that cannot be read are n/a.
#
#   scripts/run_step2.sh            full sweep (hours at 1,000,000 points)
#   QUICK=1 scripts/run_step2.sh    smoke test: n = 3000, one seed, output to a temporary directory
#   OUT=dir PIN=cpu SEEDS="1 2" LEAF=20 scripts/run_step2.sh
#
# Every --mode kd run also times nanoflann on the same data, so the kd-tree rows come with the "on" and the "off" runs
# (two independent measurements of it). The simulator traces the tree, and a traced tree never has the shortcut, so the
# simulated misses below are those of the walk, that is of "shortcut off"; they do not change with the switch.
set -euo pipefail
cd "$(dirname "$0")/.."
BENCH=build/sqt_bench
[ -x "$BENCH" ] || { echo "build first: make build" >&2; exit 1; }

PIN=${PIN:-0}
SEEDS=${SEEDS:-"1 2"}
LEAF=${LEAF:-20}
OUT=${OUT:-results}
PREFIX=${PREFIX:-}  # label prefix, e.g. "rerun " (scripts/run_rerun_clustered.sh)
NS=100000,1000000
DISTS=uniform,clustered
SIMQ=20000
if [ -n "${QUICK:-}" ]; then
  NS=3000
  SEEDS=1
  OUT=$(mktemp -d)
  SIMQ=2000
  echo "QUICK: writing to $OUT"
fi

for seed in $SEEDS; do
  for qmode in data uniform; do
    for sc in on off; do
      # kd comparison: box sides .001 .01 .1 (aspect 1, 10, 100), balls, nn, locate, updates; kd-tree rows included
      $BENCH --mode kd --n $NS --dist $DISTS --query-mode $qmode --kd-leaf "$LEAF" --shortcut $sc --seed "$seed" \
        --pin "$PIN" --out "$OUT" --label "${PREFIX:-}step2 kd shortcut-$sc $qmode seed $seed"
      # per-result time, cycles, branch misses; boxes of side .001 .01 .1 and 1 (the whole domain)
      $BENCH --mode walk --n $NS --dist $DISTS --query-mode $qmode --shortcut $sc --seed "$seed" \
        --pin "$PIN" --out "$OUT" --label "${PREFIX:-}step2 walk shortcut-$sc $qmode seed $seed"
    done
  done
done

# Simulated misses of range queries on the tower32 layout (always the walk; see above), L1/L2/L3 and ideal cache.
[ -n "${NOSIM:-}" ] || for rf in 0.001 0.01 0.1; do
  $BENCH --mode sim --variant tower32 --alloc arena --op range --range-frac "$rf" --n $NS --dist $DISTS \
    --query-mode data --sim-queries $SIMQ --out "$OUT" --label "step2 sim range-frac $rf"
  sleep 1  # result files are named by the second
done
