#!/usr/bin/env bash
# Step 5 of docs/plan.md, hardware part: simulated and measured misses side by side (--mode both), for the four layouts
# (baseline, compact, compact32, tower32), on uniform points (the L1 gap and the per-change attribution) and on the two
# real point sets (GeoNames, NYC taxi). One file per command, labels "hw5 <set> n=<n> seed <s>". Needs
# kernel.perf_event_paranoid <= 2 (a counter that cannot be read is n/a). Run it alone on a quiet machine, governor on
# performance.
#
# usage: scripts/run_step5_hw.sh [CPU]     environment: SEEDS="1 2", SIZES="100000 1000000", SETS="uniform geonames taxi"
set -euo pipefail
cd "$(dirname "$0")/.."
CPU="${1:-2}"
SEEDS="${SEEDS:-1 2}"
SIZES="${SIZES:-100000 1000000}"
SETS="${SETS:-uniform geonames taxi}"
OUT="${OUT:-results}"
OPS="${OPS:-locate,nn,erase,range}"
BIN=build/sqt_bench
[ -x "$BIN" ] || { echo "run make build first" >&2; exit 1; }
[ "$(cat /proc/sys/kernel/perf_event_paranoid)" -le 2 ] || { echo "perf_event_paranoid is above 2" >&2; exit 1; }
for set in $SETS; do
  FRAC=0.001
  case "$set" in
    uniform) SRC=(--dist uniform --query-mode uniform) ;;
    geonames) SRC=(--csv data/geonames/geonames-2m.csv --query-mode data) ;;
    # The whole city is 0.2 percent of the domain: a box of side 0.001 returns nearly every point and its trace needs
    # tens of GB (this killed the first run). A box of side 1e-6 returns about 100 to 1,000 points.
    taxi) SRC=(--csv data/nyctaxi/nyctaxi-2m.csv --query-mode data); FRAC=0.000001 ;;
    *) echo "unknown set $set" >&2; exit 1 ;;
  esac
  for n in $SIZES; do
    for seed in $SEEDS; do
      echo "== $set n=$n seed=$seed"
      # a memory cap turns a runaway trace into std::bad_alloc instead of an out-of-memory kill of the whole session
      (ulimit -v "${MEM_KB:-8000000}"; taskset -c "$CPU" "$BIN" --mode both "${SRC[@]}" --n "$n" --variant baseline,compact,compact32,tower32 \
        --alloc arena --op "$OPS" --range-frac "$FRAC" --pin "$CPU" --seed "$seed" \
        --label "hw5 $set n=$n seed $seed" --out "$OUT")
      sleep 1
    done
  done
done
