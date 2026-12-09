#!/usr/bin/env bash
# Entrypoint of the `bench` compose service: run sqt_bench, or one of the scripts, with a memory cap.
# Usage: docker compose run --rm bench [sqt_bench flags]
#        docker compose run --rm bench scripts/run_step5_hw.sh [args]     (any scripts/*.sh, same cap)
#        docker compose run --rm -e MEM_KB=4000000 bench ...              (cap in KB, default 8000000)
set -euo pipefail
cd "$(dirname "$0")/.."

# Cap the address space ourselves: a container mem_limit alone makes the kernel OOM-kill the process (exit 137, the
# file in progress is lost), while ulimit -v makes it stop with std::bad_alloc. See AGENTS.md, "Running long
# benchmarks". Soft limit only, so a script that sets its own `ulimit -v` (run_step5_hw.sh does) can still do so.
ulimit -Sv "${MEM_KB:-8000000}"

if [[ "${1:-}" == scripts/*.sh ]]; then
  exec bash "$@"
fi
exec build/sqt_bench "$@"
