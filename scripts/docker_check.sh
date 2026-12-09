#!/usr/bin/env bash
# Fairness check: do the simulated cache misses come out exactly the same in the Docker image as in a result file?
# Reviewer (only Docker needed):
#   docker compose run --rm bench scripts/docker_check.sh results/<file>.json [--max-runs N]
# Owner (needs `make build`):     scripts/docker_check.sh [REF.json] [--max-runs N]
#   with no REF, runs a small sweep with the host build, then checks that file inside the container.
# Exit 0 if every simulated number is identical, 1 otherwise. See scripts/sim_check.py.
set -euo pipefail
# Resolve a reference path against the caller's directory before moving to the repository root.
if [[ $# -ge 1 && -e "$1" ]]; then
  ref=$(realpath "$1")
  shift
  set -- "$ref" "$@"
fi
cd "$(dirname "$0")/.."

if [[ -f /.dockerenv || -f /run/.containerenv ]]; then  # Docker or Podman
  [[ $# -ge 1 ]] || { echo "usage: scripts/docker_check.sh results/<file>.json [--max-runs N]" >&2; exit 2; }
  exec python3 -I scripts/sim_check.py "$@"
fi

if [[ $# -ge 1 && $1 != --* ]]; then
  ref=$(realpath "$1")
  shift
  exec docker compose run --rm -v "$(dirname "$ref"):/check:ro" bench \
    scripts/docker_check.sh "/check/$(basename "$ref")" "$@"
fi

[[ -x build/sqt_bench ]] || { echo "no build/sqt_bench: run \`make build\`, or pass a reference file" >&2; exit 2; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "host sweep (memory-capped) into $tmp"
(ulimit -v 8000000; build/sqt_bench --mode sim --n 10000,100000 --dist uniform,clustered --alloc arena \
  --variant baseline,tower32 --op nn --label "docker_check host" --out "$tmp" >/dev/null)
chmod 755 "$tmp" && chmod 644 "$tmp"/*.json
if docker compose run --rm -v "$tmp:/check:ro" bench scripts/docker_check.sh /check/"$(basename "$tmp"/*.json)" "$@"; then
  echo "container and host simulated misses are identical"
else
  echo "container and host simulated misses DIFFER" >&2
  exit 1
fi
