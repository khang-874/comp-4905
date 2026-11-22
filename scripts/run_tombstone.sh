#!/usr/bin/env bash
# The tombstone variant (docs/plan.md step 1.4, docs/decisions.md "tombstone32") against tower32 and nanoflann.
# Writes results/<host>-<time>.json, one file per run, every label starting "tombstone " and ending in the seed (so the
# Compare tab groups the seeds of a set). Run it alone on a quiet machine, serially; the lead times it. Hardware
# counters are n/a where perf_event_paranoid forbids them.
#
# Three parts (PARTS="kd mixed misses", default all):
#   kd      --mode kd --variant tombstone32: the usual kd rows, plus "sqt tombstone" rows for each rebuild threshold:
#           update, update split (erase, insert), and nearest neighbour and box queries after 10%, 50% and 100% of n
#           pairs, against tower32 on the same updates and nanoflann.        labels "tombstone kd seed S"
#   mixed   --mode mixed --variant tombstone32: rounds of u erase-insert pairs and one listing box query, u = 1, 10, 100,
#           1000, for each rebuild threshold, beside the tower32 rebuild policies. Slow at n = 1,000,000 (n pairs, at
#           most 200,000, in rounds of u), so MIXED_SIZES defaults to 100000 only.   labels "tombstone mixed seed S"
#   misses  simulated misses and hardware time for erase, insert, locate, nn and range on a fresh tree (tower32 and
#           tombstone32), and locate misses after batches of updates (--mode churn) for the thresholds.
#                                                                         labels "tombstone misses ..." and "tombstone churn ..."
#
# usage:  scripts/run_tombstone.sh            (PIN env: CPU to pin to, default 2; -1 for no pinning)
#         environment: PIN=2 SEEDS="1 2" SIZES="100000 1000000" MIXED_SIZES="100000" DISTS="uniform clustered"
#                      THRESHOLDS="0.5,0.25,0.1,never" PARTS="kd mixed misses" OUT=results
# Smoke test:  OUT=/tmp/out SEEDS=1 SIZES=3000 MIXED_SIZES=30000 DISTS=uniform scripts/run_tombstone.sh
set -euo pipefail
cd "$(dirname "$0")/.."
PIN="${PIN:-2}"
SEEDS="${SEEDS:-1 2}"
SIZES="${SIZES:-100000 1000000}"
MIXED_SIZES="${MIXED_SIZES:-100000}"
DISTS="${DISTS:-uniform clustered}"
THRESHOLDS="${THRESHOLDS:-0.5,0.25,0.1,never}"
PARTS="${PARTS:-kd mixed misses}"
OUT="${OUT:-results}"
BIN=build/sqt_bench
[ -x "$BIN" ] || { echo "run make build first" >&2; exit 1; }
mkdir -p "$OUT"
RUN=("$BIN")
if [ "$PIN" -ge 0 ] && command -v taskset >/dev/null; then RUN=(taskset -c "$PIN" "$BIN"); fi
has() { [[ " $PARTS " == *" $1 "* ]]; }

for dist in $DISTS; do
  if has kd; then
    for n in $SIZES; do
      for seed in $SEEDS; do
        echo "== kd n=$n dist=$dist seed=$seed"
        "${RUN[@]}" --mode kd --variant tombstone32 --alloc arena --n "$n" --dist "$dist" --query-mode data \
          --kd-leaf 20 --tomb-dead "$THRESHOLDS" --pin "$PIN" --seed "$seed" \
          --label "tombstone kd seed $seed" --out "$OUT"
      done
    done
  fi
  if has mixed; then
    for n in $MIXED_SIZES; do
      for seed in $SEEDS; do
        echo "== mixed n=$n dist=$dist seed=$seed"
        "${RUN[@]}" --mode mixed --variant tombstone32 --alloc arena --n "$n" --dist "$dist" \
          --tomb-dead "$THRESHOLDS" --pin "$PIN" --seed "$seed" \
          --label "tombstone mixed seed $seed" --out "$OUT"
      done
    done
  fi
  if has misses; then
    for n in $SIZES; do
      for seed in $SEEDS; do
        echo "== misses n=$n dist=$dist seed=$seed"
        # a fresh tree: no dead leaves, so this is the cost of the mark-and-skip code alone (hardware and simulated)
        "${RUN[@]}" --mode both --variant tower32,tombstone32 --alloc arena --n "$n" --dist "$dist" \
          --op erase,insert,locate,nn,range --query-mode data --pin "$PIN" --seed "$seed" \
          --label "tombstone misses seed $seed" --out "$OUT"
        # locate misses after batches of updates, with dead leaves piling up (never) or rebuilt at 0.5
        for th in 0.5 never; do
          "${RUN[@]}" --mode churn --variant tombstone32 --alloc arena --n "$n" --dist "$dist" --op locate \
            --query-mode data --tomb-dead "$th" --seed "$seed" --label "tombstone churn $th seed $seed" --out "$OUT"
        done
      done
    done
  fi
done
