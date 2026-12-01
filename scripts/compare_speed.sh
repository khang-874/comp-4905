#!/usr/bin/env bash
# Hardware speed of the current working tree against another commit, for a change that must not slow the trees down
# (for example the shared algorithms of branch experiment/shared-algorithms, decisions 2026-12-01).
#
#   scripts/compare_speed.sh [REF] [ROUNDS] [CPU] [N]     defaults: main 5 2 100000
#
# Builds REF in a temporary git worktree and the current tree in a temporary build directory (Release, as `make
# build`), then runs `sqt_bench --mode hw` for every variant and operation, alternating old and new ROUNDS times so
# that drift of the machine hits both alike, pinned to CPU. Prints the median time per operation of each and the
# difference, with the L1 misses next to it (they should be equal: the traced accesses are the same). Nothing is
# written to results/. Run it on a quiet machine with the `performance` governor; read differences below about 3
# percent as noise.
set -euo pipefail
REF=${1:-main}
ROUNDS=${2:-5}
CPU=${3:-2}
N=${4:-100000}
ROOT=$(git rev-parse --show-toplevel)
TMP=$(mktemp -d)
trap 'git -C "$ROOT" worktree remove --force "$TMP/old-src" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT

echo "building $REF and the working tree in $TMP" >&2
git -C "$ROOT" worktree add -q --detach "$TMP/old-src" "$REF"
for side in old new; do
  src="$ROOT/backend"
  [ "$side" = old ] && src="$TMP/old-src/backend"
  cmake -S "$src" -B "$TMP/build-$side" -G Ninja -DCMAKE_BUILD_TYPE=Release >/dev/null
  cmake --build "$TMP/build-$side" --target sqt_bench >/dev/null
done

for round in $(seq 1 "$ROUNDS"); do
  echo "round $round of $ROUNDS" >&2
  for side in old new; do
    (
      ulimit -v 8000000
      "$TMP/build-$side/sqt_bench" --mode hw --n "$N" --dist uniform --alloc arena \
        --variant baseline,compact,compact32,tower32,tombstone32 --op locate,insert,erase,range,nn \
        --queries 100000 --repeats 3 --pin "$CPU" --out ''
    ) 2>&1 | grep ' hw ' | sed "s/^/$side /"
  done
done >"$TMP/runs.log"

python3 - "$TMP/runs.log" "$REF" <<'EOF'
import collections, re, statistics, sys
runs = collections.defaultdict(list)
for line in open(sys.argv[1]):
    m = re.match(r'(old|new) \S+\s+\S+\s+(\S+)\s+(\S+)\s+n=\S+\s+hw (\d+) ns/op L1d-load-misses=(\S+)', line)
    if m:
        l1 = float(m[5]) if m[5] not in ('n/a', 'null') else float('nan')
        runs[(m[2], m[3], m[1])].append((int(m[4]), l1))
print(f"old = {sys.argv[2]}, new = working tree; median ns per operation over the rounds")
print(f"{'variant':12}{'op':8}{'old ns':>8}{'new ns':>8}{'change':>8}{'old L1':>8}{'new L1':>8}")
for (variant, op) in sorted({(k[0], k[1]) for k in runs}):
    o, n = runs[(variant, op, 'old')], runs[(variant, op, 'new')]
    if not o or not n:
        continue
    ot, nt = statistics.median(x[0] for x in o), statistics.median(x[0] for x in n)
    ol, nl = statistics.median(x[1] for x in o), statistics.median(x[1] for x in n)
    print(f"{variant:12}{op:8}{ot:8.0f}{nt:8.0f}{(nt / ot - 1) * 100:+7.1f}%{ol:8.1f}{nl:8.1f}")
EOF
