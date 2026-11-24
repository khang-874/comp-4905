#!/usr/bin/env bash
# The kd comparison with PCL's octree added (sqt_bench --mode kd prints sqt, kd and pcl rows). Labels start with "pcl ".
# Findings: docs/findings.md, "The skip quadtree against PCL's octree". Run it alone on the machine; about an hour.
#   scripts/run_pcl.sh [CPU]      OUT=dir SEEDS="1 2" MEM_KB=4000000 to change the defaults
# Part 1: seven distributions, 100,000 and 1,000,000 points, both query modes, leaf 20 (as the step 2 runs).
# Part 2: the PCL octree depth swept on uniform data at 1,000,000 points, so its default depth is not a handicap.
# Part 3: the depth swept on the sets where the automatic depth (which assumes an even spread) is wrong: clustered, zipf,
# ring, at 1,000,000 points, so the comparison also has PCL at a depth that suits the data.
# PARTS="3" runs only part 3. Every command runs under a memory cap (AGENTS.md, "Running long benchmarks").
set -euo pipefail
cd "$(dirname "$0")/.."
BENCH=build/sqt_bench
[ -x "$BENCH" ] || { echo "build first: make build" >&2; exit 1; }
CPU=${1:-2}
OUT=${OUT:-results}
SEEDS=${SEEDS:-"1 2"}
PARTS=${PARTS:-"1 2 3"}
has() { [[ " $PARTS " == *" $1 "* ]]; }
if has 1; then
for seed in $SEEDS; do
  for qmode in data uniform; do
    (ulimit -v "${MEM_KB:-4000000}"; $BENCH --mode kd --variant tower32 --alloc arena --kd-leaf 20 --n 100000,1000000 \
      --dist uniform,clustered,gaussian,exponential,grid,ring,zipf --query-mode "$qmode" --seed "$seed" --pin "$CPU" \
      --label "pcl kd $qmode seed $seed" --out "$OUT")
    sleep 1
  done
done
fi
if has 2; then
for depth in 6 7 9 10; do   # 8 is the automatic depth at 1,000,000 points and is in part 1
  (ulimit -v "${MEM_KB:-4000000}"; $BENCH --mode kd --variant tower32 --alloc arena --kd-leaf 20 --n 1000000 \
    --dist uniform --query-mode data --seed 1 --pin "$CPU" --pcl-depth "$depth" \
    --label "pcl depth $depth" --out "$OUT")
  sleep 1
done
fi
if has 3; then
for dist in clustered zipf ring; do
  for depth in 10 12 14; do
    (ulimit -v "${MEM_KB:-4000000}"; $BENCH --mode kd --variant tower32 --alloc arena --kd-leaf 20 --n 1000000 \
      --dist "$dist" --query-mode data --seed 1 --pin "$CPU" --pcl-depth "$depth" \
      --label "pcl depth $dist $depth" --out "$OUT")
    sleep 1
  done
done
fi
