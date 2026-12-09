#!/usr/bin/env bash
# Step 3, second real point set: the two application workloads of `sqt_bench --mode app` (docs/datasets.md) on the
# NYC taxi pickup points (scripts/prepare_nyctaxi.py), at 100,000 and 1,000,000 points, 2 seeds, as scripts/run_step3.sh
# does for GeoNames. Run it alone on the machine (timing). It writes results/<host>-<time>.json files labelled
# "geoapp nyctaxi n=<n> seed <s>"; they belong to the `geoapp *` row of docs/results-index.md (update its file count),
# and the findings need a paragraph before they are committed (make check-docs).
#
#   scripts/run_step3b.sh                 the real runs
#   SMOKE=1 scripts/run_step3b.sh         20,000 points, results go to a temporary directory, nothing is added to results/
#   PIN=3 scripts/run_step3b.sh           pin to another CPU (default 0, as the other runs); PIN=-1 for none
#   NAME=... CSV=... scripts/run_step3b.sh   another converted point set under the same recipe (label uses NAME)
set -euo pipefail
cd "$(dirname "$0")/.."

NAME=${NAME:-nyctaxi}
CSV=${CSV:-data/nyctaxi/nyctaxi-2m.csv}
PIN=${PIN:-0}
KD_LEAF=${KD_LEAF:-20}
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
  if [[ "$NAME" != nyctaxi ]]; then
    echo "$CSV not found; prepare it first (docs/datasets.md)" >&2
    exit 1
  fi
  if [[ -f /.dockerenv || -f /run/.containerenv ]]; then  # Docker or Podman
    echo "$CSV not found; make it first: docker compose run --rm data nyctaxi" >&2
    exit 1
  fi
  echo "== preparing the NYC taxi points (365 small downloads, about 10 to 20 minutes, then 1 minute of conversion)"
  python3 -I scripts/prepare_nyctaxi.py --fetch --rows 2000000 --out "$CSV"
fi

make build
BENCH=build/sqt_bench

for n in $SIZES; do
  for seed in $SEEDS; do
    echo "== $NAME, n = $n, seed $seed"
    $BENCH --mode app --csv "$CSV" --n "$n" --variant tower32 --alloc arena --kd-leaf "$KD_LEAF" --pin "$PIN" \
      --seed "$seed" --out "$OUT" --label "geoapp $NAME n=$n seed $seed"
  done
done
