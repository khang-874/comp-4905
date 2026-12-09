#!/usr/bin/env bash
# Entrypoint of the `data` compose service: make the two real point sets and check them against docs/datasets.md.
# Usage: docker compose run --rm data [geonames|nyctaxi|all]      (default all)
# An existing, non-empty file is only verified, never regenerated (delete it to make it again).
# Expected sha256 and size come from docs/datasets.md (override the path with DATASETS_MD, for tests).
# GeoNames mismatch: warning (the dump changes daily). NYC taxi mismatch: error, exit 1 (fixed API slices).
set -euo pipefail
cd "$(dirname "$0")/.."

DOC=${DATASETS_MD:-docs/datasets.md}
status=0

usage() {
  echo "usage: $0 [geonames|nyctaxi|all]" >&2
  exit 2
}

# expected <csv name> <hash|size>: read the value from the sentence "Output used for the runs: `<name>`, ..." (the hash
# may be on the next line).
expected() {
  local text
  text=$(tr '\n' ' ' <"$DOC" | grep -oE "Output used for the runs: \`$1\`[^\`]*\`[0-9a-f]{64}\`" | head -n1) || true
  case "$2" in
    hash) printf '%s\n' "$text" | grep -oE '[0-9a-f]{64}' ;;
    size) printf '%s\n' "$text" | grep -oE '[0-9][0-9,]* bytes' | tr -d ', bytes' ;;
  esac
}

# fetch <name> <csv> <kind: warn|error> <prepare command, without --out...>
fetch() {
  local name=$1 csv=$2 kind=$3
  shift 3
  mkdir -p "$(dirname "$csv")"
  if [[ -s "$csv" ]]; then
    echo "== $name: $csv exists, not regenerating (delete it to make it again)"
  else
    echo "== $name: making $csv"
    # Write to .part and rename on success: an interrupted run must not leave a truncated file that the next run
    # would take for a finished one.
    "$@" --out "$csv.part"
    mv "$csv.part" "$csv"
  fi
  local want_hash want_size got_hash got_size
  want_hash=$(expected "$(basename "$csv")" hash || true)
  want_size=$(expected "$(basename "$csv")" size || true)
  if [[ -z "$want_hash" || -z "$want_size" ]]; then
    echo "ERROR: could not read the expected sha256 and size of $(basename "$csv") from $DOC" >&2
    exit 1
  fi
  got_hash=$(sha256sum "$csv" | cut -d' ' -f1)
  got_size=$(stat -c %s "$csv")
  echo "   sha256 $got_hash   expected $want_hash"
  echo "   bytes  $got_size   expected $want_size"
  if [[ "$got_hash" == "$want_hash" && "$got_size" == "$want_size" ]]; then
    echo "   OK: $name matches docs/datasets.md"
  elif [[ "$kind" == warn ]]; then
    echo "WARNING: $name differs from docs/datasets.md. The GeoNames dump changes daily, so results will differ from" \
      "the owner's runs." \
      "If the size is far from the expected one, the file may be truncated: delete $csv and run again." >&2
  else
    echo "ERROR: $name differs from docs/datasets.md (a fixed API slice: it must match). Delete $csv and run again." >&2
    status=1
  fi
}

geonames() {
  fetch geonames data/geonames/geonames-2m.csv warn \
    python3 -I scripts/prepare_geonames.py --download --rows 2000000
}
nyctaxi() {
  fetch nyctaxi data/nyctaxi/nyctaxi-2m.csv error \
    python3 -I scripts/prepare_nyctaxi.py --fetch --rows 2000000
}

case "${1:-all}" in
  geonames) geonames ;;
  nyctaxi) nyctaxi ;;
  all) geonames; nyctaxi ;;
  *) usage ;;
esac
exit $status
