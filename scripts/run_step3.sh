#!/usr/bin/env bash
# Step 3 of docs/plan.md, end to end: make sure the real data is there, build, then run the two application workloads
# of `sqt_bench --mode app` (docs/datasets.md) on the GeoNames points at 100,000 and 1,000,000 points, 2 seeds.
# Run it alone on the machine (timing): a run takes 7 s at 200,000 points, so a few minutes in all (the 1,000,000 point
# runs were not timed by whoever wrote the script). It writes results/<host>-<time>.json files labelled
# "geoapp geonames n=<n> seed <s>" (and "geoapp <dist> ..." for the controls); add a row `geoapp *` to
# docs/results-index.md and write the findings section before committing them (make check-docs).
#
#   scripts/run_step3.sh                 the real runs
#   SMOKE=1 scripts/run_step3.sh         20,000 points, results go to a temporary directory, nothing is added to results/
#   CONTROLS=1 scripts/run_step3.sh      also run the same workloads on generated uniform and zipf points
#   PIN=3 scripts/run_step3.sh           pin to another CPU (default 0, as the other runs); PIN=-1 for none
set -euo pipefail
cd "$(dirname "$0")/.."

CSV=${CSV:-data/geonames/geonames-2m.csv}
PIN=${PIN:-0}
KD_LEAF=${KD_LEAF:-20}  # as the kd comparison on five more distributions
SEEDS=${SEEDS:-"1 2"}
SIZES=${SIZES:-"100000 1000000"}
OUT=results
if [[ -n "${SMOKE:-}" ]]; then
  SIZES=20000
  SEEDS=1
  OUT=$(mktemp -d)
  echo "smoke run: results go to $OUT"
fi

if [[ ! -s "$CSV" ]]; then
  if [[ -f /.dockerenv || -f /run/.containerenv ]]; then  # Docker or Podman
    echo "$CSV not found; make it first: docker compose run --rm data geonames" >&2
    exit 1
  fi
  echo "== preparing the GeoNames points (downloads about 420 MB, 1 minute of conversion)"
  python3 -I scripts/prepare_geonames.py --download --rows 2000000 --out "$CSV"
fi

make build
BENCH=build/sqt_bench

for n in $SIZES; do
  for seed in $SEEDS; do
    echo "== geonames, n = $n, seed $seed"
    $BENCH --mode app --csv "$CSV" --n "$n" --variant tower32 --alloc arena --kd-leaf "$KD_LEAF" --pin "$PIN" \
      --seed "$seed" --out "$OUT" --label "geoapp geonames n=$n seed $seed"
  done
done

if [[ -n "${CONTROLS:-}" ]]; then
  for n in $SIZES; do
    for seed in $SEEDS; do
      echo "== generated controls, n = $n, seed $seed"
      $BENCH --mode app --dist uniform,zipf --n "$n" --variant tower32 --alloc arena --kd-leaf "$KD_LEAF" --pin "$PIN" \
        --seed "$seed" --out "$OUT" --label "geoapp control n=$n seed $seed"
    done
  done
fi
