#!/usr/bin/env bash
# The timings that predate the occupied-cell rule of the whole-cell shortcut (decisions 2026-11-22), run again on the PC
# with the rule in the tree. Labels are "rerun <old label>" and belong to the `rerun *` rows of docs/results-index.md
# (findings: "Timings re-run under the occupied-cell rule"). Run it alone on the machine (timing); a few hours.
#   1. step 1 (scripts/run_step1.sh): erase, insert, locate; uniform and clustered; overlay on and off; 3 seeds
#   2. step 2 (scripts/run_step2.sh): kd comparison and walk profile, shortcut on and off, 2 seeds (no sim runs: unaffected)
#   3. the five more distributions (the `kddist *` runs, PC instead of laptop), 2 seeds, both query modes
set -euo pipefail
cd "$(dirname "$0")/.."
make build
PREFIX="rerun " scripts/run_step1.sh 2
PREFIX="rerun " NOSIM=1 scripts/run_step2.sh
for seed in 1 2; do
  for qmode in data uniform; do
    build/sqt_bench --mode kd --variant tower32 --alloc arena --kd-leaf 20 --n 100000,1000000 \
      --dist gaussian,exponential,grid,ring,zipf --query-mode "$qmode" --seed "$seed" --pin 0 \
      --label "rerun kddist $qmode seed $seed" --out results
  done
done
