#!/usr/bin/env python3
"""Tables for findings.md, "The skip quadtree against PCL's octree", from the `pcl kd *` and `pcl depth *` files.

    python3 -I scripts/pcl_table.py [data|uniform]     markdown; query mode of the `pcl kd` runs (default data)

Times are ns per operation, the mean over the two seeds of each run's median over 3 passes. "sqt" is tower32 built with
bulk_build (shortcut on), "kd" nanoflann (leaf 20), "pcl" PCL's octree (depth chosen for about 20 points per leaf).
"""
import glob
import json
import re
import sys
from collections import defaultdict
from statistics import mean

QMODE = sys.argv[1] if len(sys.argv) > 1 else "data"
DISTS = ["uniform", "clustered", "gaussian", "exponential", "grid", "ring", "zipf"]
# (column title, group, what, {structure: detail})
PICK = [
    ("locate", "locate", "find a stored point", {"sqt": "", "kd": "nearest at distance 0", "pcl": "nearest at distance 0"}),
    ("locate (voxel)", "locate", "find a stored point", {"pcl": "voxel occupied (isVoxelOccupiedAtPoint)"}),
    ("nn", "nn", "nearest neighbour", {"sqt": "eps 0.0", "kd": "eps 0.0", "pcl": "exact (nearestKSearch)"}),
    ("box .01", "box", "box side 0.01, aspect 1", {"sqt": "eps 0.0", "kd": "exact", "pcl": "exact (boxSearch)"}),
    ("box .1", "box", "box side 0.1, aspect 1", {"sqt": "eps 0.0", "kd": "exact", "pcl": "exact (boxSearch)"}),
    ("box .1 a100", "box", "box side 0.1, aspect 100", {"sqt": "eps 0.0", "kd": "exact", "pcl": "exact (boxSearch)"}),
    ("ball .01", "ball", "ball diameter 0.01", {"sqt": "eps 0.0, ball query", "kd": "exact", "pcl": "exact (radiusSearch)"}),
    ("ball .1", "ball", "ball diameter 0.1", {"sqt": "eps 0.0, ball query", "kd": "exact", "pcl": "exact (radiusSearch)"}),
    ("update pair", "update", "erase + insert pairs (n pairs)", {"sqt": "ns per update", "kd": "logarithmic forest", "pcl": "erase takes one index out of its leaf"}),
]
data = defaultdict(list)  # (dist, n, structure, column) -> [ns]
extra = defaultdict(list)  # (dist, n, structure, key) -> [value]
mism = defaultdict(int)
for path in sorted(glob.glob("results/*.json") + glob.glob("results/archive/*.json"), key=lambda p: p.split("/")[-1]):
    d = json.load(open(path))
    m = re.match(r"pcl kd (\w+) seed (\d+)", d.get("label", ""))
    if not m or m.group(1) != QMODE:
        continue
    for run in d["runs"]:
        c, kd = run["config"], run["kd"]
        key = (c["dist"], c["n"])
        for r in kd["rows"]:
            if r["group"] == "build":
                extra[key + (r["structure"], "build_ms")].append(r["build_ms"])
                extra[key + (r["structure"], "bytes")].append(r["bytes_per_point"])
            for title, g, w, dets in PICK:
                if r["group"] == g and r["what"] == w and dets.get(r["structure"]) == r["detail"]:
                    data[key + (r["structure"], title)].append(r["ns_per_op"])
                    if r["structure"] == "pcl" and "mismatch" in r:
                        mism[key] += r["mismatch"]
        extra[key + ("pcl", "depth")].append(kd["pcl_depth"])


def v(k):
    return mean(data[k]) if data.get(k) else None


def f(x, p=0):
    return "-" if x is None else f"{x:,.{p}f}"


for n in (100000, 1000000):
    print(f"\n#### {n:,} points, queries {QMODE}\n")
    print("| set | build ms sqt / kd / pcl | bytes per point sqt / kd / pcl | pcl depth |")
    print("|---|---|---|---|")
    for ds in DISTS:
        k = (ds, n)
        if (k + ("pcl", "depth")) not in extra:
            continue
        b = [mean(extra[k + (s, "build_ms")]) for s in ("sqt", "kd", "pcl")]
        y = [mean(extra[k + (s, "bytes")]) for s in ("sqt", "kd", "pcl")]
        print(f"| {ds} | {' / '.join(f(x, 0) for x in b)} | {' / '.join(f(x, 0) for x in y)} | {extra[k + ('pcl','depth')][0]} |")
    print("\nns per operation, sqt / kd / pcl:\n")
    print("| set | " + " | ".join(t for t, *_ in PICK) + " |")
    print("|---|" + "---|" * len(PICK))
    for ds in DISTS:
        cells = []
        for title, *_ in PICK:
            s, kdv, p = (v((ds, n, st, title)) for st in ("sqt", "kd", "pcl"))
            cells.append(f"{f(s)} / {f(kdv)} / {f(p)}" if title != "locate (voxel)" else f(p))
        print(f"| {ds} | " + " | ".join(cells) + " |")
    print("\nTime of pcl divided by sqt (above 1: pcl slower); kd divided by sqt in brackets:\n")
    print("| set | " + " | ".join(t for t, *_ in PICK if t != "locate (voxel)") + " |")
    print("|---|" + "---|" * (len(PICK) - 1))
    for ds in DISTS:
        cells = []
        for title, *_ in PICK:
            if title == "locate (voxel)":
                continue
            s, kdv, p = (v((ds, n, st, title)) for st in ("sqt", "kd", "pcl"))
            cells.append("-" if not (s and p) else f"{p / s:.2f} ({kdv / s:.2f})" if kdv else f"{p / s:.2f}")
        print(f"| {ds} | " + " | ".join(cells) + " |")
    print("\nbox/ball queries (50 sampled per scenario) whose count differed from the kd-tree's, summed over scenarios and seeds: "
          + ", ".join(f"{ds} {mism[(ds, n)]}" for ds in DISTS if (ds, n) in mism))

# depth sweep
print("\n#### PCL depth on uniform, 1,000,000 points, queries data, seed 1\n")
rows = {}
for path in sorted(glob.glob("results/*.json") + glob.glob("results/archive/*.json"), key=lambda p: p.split("/")[-1]):
    d = json.load(open(path))
    m = re.match(r"pcl depth (\d+)", d.get("label", ""))
    if m:
        rows[int(m.group(1))] = d["runs"][0]["kd"]
for path in sorted(glob.glob("results/*.json") + glob.glob("results/archive/*.json"), key=lambda p: p.split("/")[-1]):  # the automatic depth, from part 1 (seed 1)
    d = json.load(open(path))
    if d.get("label") == f"pcl kd {QMODE} seed 1":
        for run in d["runs"]:
            if run["config"]["dist"] == "uniform" and run["config"]["n"] == 1000000:
                rows[run["kd"]["pcl_depth"]] = run["kd"]
print("| depth | build ms | bytes per point | locate | nn | box .01 | box .1 | ball .01 | update pair |")
print("|---|---|---|---|---|---|---|---|---|")
for dep in sorted(rows):
    kd = rows[dep]
    def g(group, what, det):
        for r in kd["rows"]:
            if r["structure"] == "pcl" and r["group"] == group and r["what"] == what and r["detail"] == det:
                return r["ns_per_op"]
    b = next(r for r in kd["rows"] if r["group"] == "build" and r["structure"] == "pcl")
    print(f"| {dep} | {b['build_ms']:.0f} | {b['bytes_per_point']:.0f} | {f(g('locate','find a stored point','nearest at distance 0'))} | "
          f"{f(g('nn','nearest neighbour','exact (nearestKSearch)'))} | {f(g('box','box side 0.01, aspect 1','exact (boxSearch)'))} | "
          f"{f(g('box','box side 0.1, aspect 1','exact (boxSearch)'))} | {f(g('ball','ball diameter 0.01','exact (radiusSearch)'))} | "
          f"{f(g('update','erase + insert pairs (n pairs)','erase takes one index out of its leaf'))} |")

# hardware counters per operation, 1,000,000 points, uniform and clustered, queries QMODE, mean over seeds
print(f"\n#### Misses per operation (hardware counters), 1,000,000 points, queries {QMODE}: L1d load misses / last-level load misses, sqt | kd | pcl\n")
CTR = [("locate", "locate", "find a stored point", {"sqt": "", "kd": "nearest at distance 0", "pcl": "nearest at distance 0"}),
       ("nn", "nn", "nearest neighbour", {"sqt": "eps 0.0", "kd": "eps 0.0", "pcl": "exact (nearestKSearch)"}),
       ("box .01", "box", "box side 0.01, aspect 1", {"sqt": "eps 0.0", "kd": "exact", "pcl": "exact (boxSearch)"}),
       ("box .1", "box", "box side 0.1, aspect 1", {"sqt": "eps 0.0", "kd": "exact", "pcl": "exact (boxSearch)"})]
acc = defaultdict(list)
for path in sorted(glob.glob("results/*.json") + glob.glob("results/archive/*.json"), key=lambda p: p.split("/")[-1]):
    d = json.load(open(path))
    m = re.match(r"pcl kd (\w+) seed (\d+)", d.get("label", ""))
    if not m or m.group(1) != QMODE:
        continue
    for run in d["runs"]:
        c = run["config"]
        if c["n"] != 1000000 or c["dist"] not in ("uniform", "clustered"):
            continue
        for r in run["kd"]["rows"]:
            for title, g, w, dets in CTR:
                if r["group"] == g and r["what"] == w and dets.get(r["structure"]) == r["detail"]:
                    for k in ("L1d-load-misses", "LLC-load-misses"):
                        if r.get(k) is not None:
                            acc[(c["dist"], title, r["structure"], k)].append(r[k])
print("| set | " + " | ".join(t for t, *_ in CTR) + " |")
print("|---|" + "---|" * len(CTR))
for ds in ("uniform", "clustered"):
    cells = []
    for title, *_ in CTR:
        parts = []
        for k in ("L1d-load-misses", "LLC-load-misses"):
            parts.append(" ".join(f(mean(acc[(ds, title, s, k)]), 1) if acc.get((ds, title, s, k)) else "-" for s in ("sqt", "kd", "pcl")))
        cells.append(" / ".join(parts))
    print(f"| {ds} | " + " | ".join(cells) + " |")

# part 3: the depth swept on the sets where the automatic depth is wrong
print("\n#### PCL depth on clustered, zipf and ring, 1,000,000 points, queries data, seed 1 (sqt and kd from the same run)\n")
print("| set | depth | pcl locate | nn | box .01 | box .1 | ball .01 | update pair | build ms | bytes per point |")
print("|---|---|---|---|---|---|---|---|---|---|")
def ns(kd, s, group, what, det):
    for r in kd["rows"]:
        if r["structure"] == s and r["group"] == group and r["what"] == what and r["detail"] == det:
            return r["ns_per_op"]
sets = defaultdict(dict)
for path in sorted(glob.glob("results/*.json") + glob.glob("results/archive/*.json"), key=lambda p: p.split("/")[-1]):
    d = json.load(open(path))
    m = re.match(r"pcl depth (\w+) (\d+)", d.get("label", ""))
    if m:
        sets[m.group(1)][int(m.group(2))] = d["runs"][0]["kd"]
    if d.get("label") == f"pcl kd {QMODE} seed 1":
        for run in d["runs"]:
            if run["config"]["n"] == 1000000 and run["config"]["dist"] in ("clustered", "zipf", "ring"):
                sets[run["config"]["dist"]][run["kd"]["pcl_depth"]] = run["kd"]
for ds in ("clustered", "zipf", "ring"):
    for dep in sorted(sets[ds]):
        kd = sets[ds][dep]
        b = next(r for r in kd["rows"] if r["group"] == "build" and r["structure"] == "pcl")
        print(f"| {ds} | {dep} | {f(ns(kd,'pcl','locate','find a stored point','nearest at distance 0'))} | "
              f"{f(ns(kd,'pcl','nn','nearest neighbour','exact (nearestKSearch)'))} | {f(ns(kd,'pcl','box','box side 0.01, aspect 1','exact (boxSearch)'))} | "
              f"{f(ns(kd,'pcl','box','box side 0.1, aspect 1','exact (boxSearch)'))} | {f(ns(kd,'pcl','ball','ball diameter 0.01','exact (radiusSearch)'))} | "
              f"{f(ns(kd,'pcl','update','erase + insert pairs (n pairs)','erase takes one index out of its leaf'))} | {b['build_ms']:.0f} | {b['bytes_per_point']:.0f} |")
    k0 = next(iter(sets[ds].values()))
    print(f"| {ds} (sqt / kd) | - | {f(ns(k0,'sqt','locate','find a stored point',''))} / {f(ns(k0,'kd','locate','find a stored point','nearest at distance 0'))} | "
          f"{f(ns(k0,'sqt','nn','nearest neighbour','eps 0.0'))} / {f(ns(k0,'kd','nn','nearest neighbour','eps 0.0'))} | "
          f"{f(ns(k0,'sqt','box','box side 0.01, aspect 1','eps 0.0'))} / {f(ns(k0,'kd','box','box side 0.01, aspect 1','exact'))} | "
          f"{f(ns(k0,'sqt','box','box side 0.1, aspect 1','eps 0.0'))} / {f(ns(k0,'kd','box','box side 0.1, aspect 1','exact'))} | "
          f"{f(ns(k0,'sqt','ball','ball diameter 0.01','eps 0.0, ball query'))} / {f(ns(k0,'kd','ball','ball diameter 0.01','exact'))} | "
          f"{f(ns(k0,'sqt','update','erase + insert pairs (n pairs)','ns per update'))} / {f(ns(k0,'kd','update','erase + insert pairs (n pairs)','logarithmic forest'))} | - | - |")
