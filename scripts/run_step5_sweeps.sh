#!/usr/bin/env bash
# Step 5, simulated miss sweeps (machine cache model): the four variants, locate/insert/erase/range/nn, 100,000 and
# 1,000,000 points, queries at stored points, 2 seeds, one file per distribution so a failure loses one file:
#   2D: the five newer distributions (gaussian, exponential, grid, ring, zipf)   labels "sweep5 <dist> seed <s>"
#   3D: uniform, clustered, gaussian, zipf                                        labels "sweep5 3d <dist> seed <s>"
# Range uses a box of 0.1% of the width in 2D and 0.3% in 3D: 1% around a dense cluster of 1,000,000 points returns about
# 100,000 points a query, and the trace of 20,000 of them does not fit in memory (the first attempt died of bad_alloc).
# Not timing, so it may share the machine. Files belong to the `sweep5 *` row of docs/results-index.md.
#   SMOKE=1 scripts/run_step5_sweeps.sh   3,000 points, one seed, results to a temporary directory
set -euo pipefail
cd "$(dirname "$0")/.."
make build
N=100000,1000000; SEEDS="1 2"; OUT=results
if [[ -n "${SMOKE:-}" ]]; then N=3000; SEEDS=1; OUT=$(mktemp -d); echo "smoke: $OUT"; fi
VARIANTS=baseline,compact,compact32,tower32
run() { # dim label dist range-frac
  for seed in $SEEDS; do
    build/sqt_bench --mode sim --dim "$1" --variant "$VARIANTS" --alloc arena --dist "$3" --n "$N" --query-mode data \
      --op locate,insert,erase,nn --seed "$seed" --label "$2 $3 seed $seed" --out "$OUT"
    sleep 1  # result files are named by the second
    build/sqt_bench --mode sim --dim "$1" --variant "$VARIANTS" --alloc arena --dist "$3" --n "$N" --query-mode data \
      --op range --range-frac "$4" --seed "$seed" --label "$2 $3 seed $seed" --out "$OUT"
    sleep 1  # result files are named by the second
  done
}
for dist in gaussian exponential grid ring zipf; do run 2 "sweep5" "$dist" 0.001; done
for dist in uniform clustered gaussian zipf; do run 3 "sweep5 3d" "$dist" 0.003; done
