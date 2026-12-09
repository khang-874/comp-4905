#!/usr/bin/env bash
# Entrypoint of the `bench` compose service: run sqt_bench with a memory cap.
# Usage: docker compose run --rm bench [sqt_bench flags]
#        MEM_KB=4000000 docker compose run --rm -e MEM_KB bench ...   (cap in KB, default 8000000)
set -euo pipefail
cd "$(dirname "$0")/.."

# Cap the address space ourselves, as scripts/run_step5_hw.sh does: a container mem_limit alone makes the kernel
# OOM-kill the process (exit 137, result files lost), while ulimit -v makes it stop with std::bad_alloc.
# See AGENTS.md, "Running long benchmarks".
ulimit -v "${MEM_KB:-8000000}"

exec build/sqt_bench "$@"
