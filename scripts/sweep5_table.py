#!/usr/bin/env python3
"""Tables of the step 5 miss sweeps (`results/*.json` and `results/archive/*.json` labelled "sweep5 ..."): simulated misses per operation on the
machine cache model, mean over seeds, as "L1 / last level", one table per size and dimension, one row per
distribution and operation, one column per variant, and the share tower32 saves against the baseline.

    python3 -I scripts/sweep5_table.py [--dim 2|3] [--results results]
"""
import argparse
import glob
import json
import statistics
from collections import defaultdict

VARIANTS = ["baseline", "compact", "compact32", "tower32"]
OPS = ["locate", "insert", "erase", "nn", "range"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dim", type=int, default=2)
    ap.add_argument("--results", default="results")
    a = ap.parse_args()
    cell = defaultdict(list)  # (n, dist, op, variant) -> [(l1, last)] per seed
    seeds = set()
    for f in glob.glob(f"{a.results}/*.json") + glob.glob(f"{a.results}/archive/*.json"):
        doc = json.load(open(f))
        if not doc.get("label", "").startswith("sweep5"):
            continue
        for run in doc["runs"]:
            c = run["config"]
            if c.get("dim", 2) != a.dim or "sim" not in run:
                continue
            miss = run["sim"]["models"][0]["miss_per_op"]
            cell[(c["n"], c["dist"], c["op"], c["variant"])].append((miss[0], miss[-1]))
            seeds.add(c["seed"])
    if not cell:
        raise SystemExit(f"no sweep5 results for dim {a.dim}")
    print(f"{a.dim}D, seeds {sorted(seeds)}; simulated misses per operation, L1 / last level (mean over seeds)\n")
    for n in sorted({k[0] for k in cell}):
        print(f"### n = {n:,}\n")
        print("| distribution | operation | " + " | ".join(VARIANTS) + " | tower32 saves (L1, last) |")
        print("|---|---|" + "---|" * (len(VARIANTS) + 1))
        for dist in sorted({k[1] for k in cell if k[0] == n}):
            for op in OPS:
                vals = {}
                for v in VARIANTS:
                    r = cell.get((n, dist, op, v))
                    if r:
                        vals[v] = (statistics.mean(x[0] for x in r), statistics.mean(x[1] for x in r))
                if not vals:
                    continue
                cols = [f"{vals[v][0]:.2f} / {vals[v][1]:.2f}" if v in vals else "" for v in VARIANTS]
                save = ""
                if "baseline" in vals and "tower32" in vals:
                    b, t = vals["baseline"], vals["tower32"]
                    pct = lambda x, y: f"{100 * (1 - y / x):.0f}%" if x > 0.05 else "n/a"
                    save = f"{pct(b[0], t[0])}, {pct(b[1], t[1])}"
                print(f"| {dist} | {op} | " + " | ".join(cols) + f" | {save} |")
        print()


if __name__ == "__main__":
    main()
