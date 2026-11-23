#!/usr/bin/env bash
# The shortcut rule check (docs/findings.md, "Why the taxi windows did not win"): the application workloads of
# `sqt_bench --mode app` on the NYC taxi points and on three altered copies of them (scripts/taxi_controls.py), with
# the whole-cell shortcut on or off; and, with RULE=new, the real runs again (taxi, GeoNames, generated controls) under
# the rule that counts the occupied cells. Run it alone on the machine (timing); about 15 minutes. Files are labelled
# "occ-rule <old|new> <name> ..." and belong to the `occ-rule *` row of docs/results-index.md.
#
#   RULE=old BENCH=/path/to/sqt_bench scripts/run_occ_rule.sh   the six controls, with a binary built before the change
#   RULE=new scripts/run_occ_rule.sh                            the six controls, then the real runs, with build/sqt_bench
#   PIN=3 scripts/run_occ_rule.sh                               pin to another CPU (default 0, as the other runs)
set -euo pipefail
cd "$(dirname "$0")/.."

RULE=${RULE:?set RULE=old or RULE=new}
BENCH=${BENCH:-build/sqt_bench}
PIN=${PIN:-0}
KD_LEAF=${KD_LEAF:-20}
OUT=${OUT:-results}
TAXI=data/nyctaxi/nyctaxi-2m.csv
GEO=data/geonames/geonames-2m.csv
CTL=data/nyctaxi/controls

[[ -s $CTL/scaled.csv ]] || python3 -I scripts/taxi_controls.py
common=(--mode app --variant tower32 --alloc arena --kd-leaf "$KD_LEAF" --pin "$PIN" --out "$OUT")

# one point set, one size and seed, the shortcut on or off
run() { # name csv shortcut n seed
  echo "== $RULE rule: $1, shortcut $3, n = $4, seed $5"
  "$BENCH" "${common[@]}" --csv "$2" --shortcut "$3" --n "$4" --seed "$5" --label "occ-rule $RULE $1 shortcut $3 n=$4 seed $5"
}

# the controls at 1,000,000 points (the copies hold a little under 2,000,000 points: jitter is 2n - 1, so it runs at 999,999)
run taxi "$TAXI" on 1000000 1
run taxi "$TAXI" off 1000000 1
run taxi-scaled "$CTL/scaled.csv" on 1000000 1
run taxi-scaled "$CTL/scaled.csv" off 1000000 1
run taxi-jitter "$CTL/jitter.csv" on 999999 1
run taxi-scaled-jitter "$CTL/scaled_jitter.csv" on 1000000 1

if [[ $RULE == new ]]; then
  for n in 100000 1000000; do
    for seed in 1 2; do
      run geonames "$GEO" on "$n" "$seed"
      [[ $n == 1000000 && $seed == 1 ]] || run taxi "$TAXI" on "$n" "$seed"  # the n=1000000 seed 1 taxi run is above
      echo "== new rule: generated uniform and zipf, n = $n, seed $seed"
      "$BENCH" "${common[@]}" --dist uniform,zipf --n "$n" --seed "$seed" --label "occ-rule new control n=$n seed $seed"
    done
  done
fi
