#!/usr/bin/env python3
"""Tables for findings.md, "Step 5, hardware": simulated against measured misses and times, from the `hw5 *` files.

    python3 -I scripts/hw5_table.py            prints markdown

The four files made before 2026-11-23 for GeoNames hold all 2,000,000 points whatever their label says (`--n` was
ignored for csv input then); they are listed as set "geonames 2M". Values are the mean over the seeds of the median
over 5 repeats; "L1 sim" is the simulator's L1 misses per operation, "L1 hw" the counter's L1d load misses.
"""
import glob
import json
import pathlib
import re
from collections import defaultdict

OLD_GEONAMES = {  # the files whose label says n=100000 / 1000000 but which hold 2,000,000 points
    "khang-tran-pc-2026-11-22T23-51-17.json", "khang-tran-pc-2026-11-22T23-56-39.json",
    "khang-tran-pc-2026-11-23T00-02-02.json", "khang-tran-pc-2026-11-23T00-07-24.json"}
VARIANTS = ["baseline", "compact", "compact32", "tower32"]
rows = defaultdict(list)  # (set, n, op, variant) -> list of dicts
for path in sorted(glob.glob("results/*.json") + glob.glob("results/archive/*.json"), key=lambda p: p.split("/")[-1]):
    d = json.load(open(path))
    m = re.match(r"hw5 (\w+) n=(\d+) seed (\d+)", d.get("label", ""))
    if not m:
        continue
    name = pathlib.Path(path).name
    s, n = m.group(1), int(m.group(2))
    if name in OLD_GEONAMES:
        s, n = "geonames 2M", 2000000
    for r in d["runs"]:
        c, hw, sim = r["config"], r.get("hw"), r.get("sim")
        if not hw or not sim:
            continue
        ctr = hw["counters"]
        g = lambda k: ctr[k]["per_op"] if k in ctr and ctr[k].get("per_op") is not None else None
        rows[(s, n, c["op"], c["variant"])].append({
            "sim_l1": sim["models"][0]["miss_per_op"][0], "sim_l3": sim["models"][0]["miss_per_op"][2],
            "acc": sim["models"][0]["access_per_op"],
            "hw_l1": g("L1d-load-misses"), "hw_llc": g("LLC-load-misses"), "ns": hw["ns_per_op"],
            "ipc": (g("instructions") / g("cycles")) if g("instructions") and g("cycles") else None,
            "run": min(v["min_running"] for v in ctr.values() if v.get("min_running") is not None),
            "loads": g("L1d-loads"), "ins": g("instructions")})


def mean(key, rs):
    v = [r[key] for r in rs if r[key] is not None]
    return sum(v) / len(v) if v else None


def f(x, spec=".1f"):
    return "n/a" if x is None else format(x, spec)


SETS = ["uniform", "geonames", "taxi", "geonames 2M"]
for s in SETS:
    sizes = sorted({k[1] for k in rows if k[0] == s})
    for n in sizes:
        print(f"\n### {s}, n = {n:,}\n")
        print("| op | layout | L1 sim | L1 hw | hw / sim | LLC sim | LLC hw | ns/op hw | tree accesses |")
        print("|---|---|---|---|---|---|---|---|---|")
        for op in ["locate", "nn", "erase", "range"]:
            for v in VARIANTS:
                rs = rows.get((s, n, op, v))
                if not rs:
                    continue
                a, b = mean("sim_l1", rs), mean("hw_l1", rs)
                print(f"| {op} | {v} | {f(a)} | {f(b)} | {f(b / a if a and b else None, '.2f')} | {f(mean('sim_l3', rs))} | "
                      f"{f(mean('hw_llc', rs), '.2f')} | {f(mean('ns', rs), '.0f')} | "
                      f"{f(mean('acc', rs))} |")

print("\n### Change against the baseline (percent fewer L1 misses, sim / hw; percent less time, hw)\n")
print("| set | n | op | compact | compact32 | tower32 | tower32 LLC sim / hw | tower32 time |")
print("|---|---|---|---|---|---|---|---|")
for s in SETS:
    for n in sorted({k[1] for k in rows if k[0] == s}):
        for op in ["locate", "nn", "erase", "range"]:
            base = rows.get((s, n, op, "baseline"))
            if not base:
                continue
            cells = []
            for v in ["compact", "compact32", "tower32"]:
                rs = rows[(s, n, op, v)]
                cells.append(f"{100 * (1 - mean('sim_l1', rs) / mean('sim_l1', base)):.0f} / "
                             f"{100 * (1 - mean('hw_l1', rs) / mean('hw_l1', base)):.0f}")
            t = rows[(s, n, op, "tower32")]
            llc = (f"{100 * (1 - mean('sim_l3', t) / mean('sim_l3', base)):.0f} / "
                   f"{100 * (1 - mean('hw_llc', t) / mean('hw_llc', base)):.0f}")
            print(f"| {s} | {n:,} | {op} | " + " | ".join(cells) + f" | {llc} | "
                  f"{100 * (1 - mean('ns', t) / mean('ns', base)):.0f} |")
