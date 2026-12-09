#!/usr/bin/env python3
"""Rerun the simulated runs of a result file with build/sqt_bench and compare the numbers exactly.

Usage: python3 -I scripts/sim_check.py REF.json [--max-runs N]

The simulated numbers (access_per_op, miss_per_op) depend only on the code, the seed and the allocator, so a
rerun on any machine must give the same values. Only the ideal-cache models are compared. The "machine" model
(set-associative, so it depends on the arena's virtual address, which ASLR changes between runs) is printed as a
note when it differs. Exit 0 if every rerun run is identical (and at least one was), else 1.
"""
import json
import os
import re
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BENCH = os.path.join(ROOT, "build", "sqt_bench")
# config key -> sqt_bench flag
FLAGS = {"n": "n", "dist": "dist", "alloc": "alloc", "variant": "variant", "op": "op", "seed": "seed",
         "sim_queries": "sim-queries", "warmup_frac": "warmup-frac", "eps": "eps", "range_frac": "range-frac",
         "query_mode": "query-mode", "dim": "dim", "queries": "queries"}
# config keys that do not change simulated numbers or are handled separately
HANDLED = set(FLAGS) | {"tomb_dead"}


def summary(c):
    s = "%s %s %s %s n=%s" % (c.get("dist"), c.get("alloc"), c.get("variant", "baseline"), c.get("op"), c.get("n"))
    if c.get("dim", 2) != 2:
        s += " dim=%s" % c["dim"]
    return s


def build_args(c, models, out):
    unknown = sorted(set(c) - HANDLED)
    if c.get("dist") == "csv":
        return None, "dist csv (the data set is not part of the image)"
    if c.get("alloc") == "malloc":
        return None, "alloc malloc (addresses depend on the C library, so misses are not reproducible)"
    if unknown:
        return None, "config field(s) with no flag mapping: " + ", ".join(unknown)
    ideal = []
    for m in models:
        g = re.fullmatch(r"ideal B=(\d+) M=(\d+)", m["name"])
        if g:
            ideal.append((g.group(1), g.group(2)))
    args = [BENCH, "--mode", "sim", "--out", out, "--label", "sim_check"]
    for k, flag in FLAGS.items():
        if k in c:
            args += ["--" + flag, str(c[k])]
    if "tomb_dead" in c:
        args += ["--tomb-dead", ",".join("never" if x < 0 else repr(x) for x in c["tomb_dead"])]  # a list
    if ideal:
        args += ["--B", ",".join(sorted({b for b, _ in ideal}, key=int)),
                 "--M", ",".join(sorted({m for _, m in ideal}, key=int))]
    return args, None


def compare(ref_models, new_models):
    """Return (list of difference strings, list of notes)."""
    diffs, notes = [], []
    new = {m["name"]: m for m in new_models}
    for m in ref_models:
        name = m["name"]
        if name == "machine":
            # Not compared: a set-associative cache maps an address to a set by bits above the 4 KB page offset, and
            # the arena's address changes from run to run (ASLR), so even two host runs differ in L2 misses.
            if name in new and new[name]["levels"] == m["levels"] and new[name]["miss_per_op"] != m["miss_per_op"]:
                notes.append("machine model not compared (set mapping depends on the arena's address): ref %s, here %s"
                             % (m["miss_per_op"], new[name]["miss_per_op"]))
            continue
        if name not in new:
            diffs.append("%s: model missing in rerun" % name)
            continue
        n = new[name]
        if m["access_per_op"] != n["access_per_op"]:
            diffs.append("%s access_per_op %r vs %r" % (name, m["access_per_op"], n["access_per_op"]))
        if m["miss_per_op"] != n["miss_per_op"]:
            diffs.append("%s miss_per_op %r vs %r" % (name, m["miss_per_op"], n["miss_per_op"]))
    return diffs, notes


def main(argv):
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 2
    ref_path, max_runs = argv[0], None
    if len(argv) >= 3 and argv[1] == "--max-runs":
        max_runs = int(argv[2])
    elif len(argv) > 1:
        print("bad arguments", file=sys.stderr)
        return 2
    if not os.access(BENCH, os.X_OK):
        print("%s not found; build with `make build` (or use the Docker image)" % BENCH, file=sys.stderr)
        return 2
    with open(ref_path) as f:
        ref = json.load(f)
    same = diff = skipped = failed = rerun = 0
    sim_runs = [r for r in ref["runs"] if "sim" in r]
    if not sim_runs:
        print("no simulated runs in %s: nothing to check" % ref_path)
        return 1
    for i, run in enumerate(sim_runs):
        c = run["config"]
        if max_runs is not None and rerun >= max_runs:
            print("--max-runs %d: %d more runs not checked" % (max_runs, len(sim_runs) - i))
            break
        args, why = build_args(c, run["sim"]["models"], "")
        if args is not None and not any(m["name"] != "machine" for m in run["sim"]["models"]):
            args, why = None, "no ideal-cache model in the file (only the machine model, which is not compared)"
        if args is None:
            skipped += 1
            print("skipped  %s: %s" % (summary(c), why))
            continue
        rerun += 1
        with tempfile.TemporaryDirectory() as tmp:
            args[args.index("--out") + 1] = tmp
            p = subprocess.run(args, capture_output=True, text=True)
            files = [x for x in os.listdir(tmp) if x.endswith(".json")]
            if p.returncode != 0 or len(files) != 1:
                failed += 1
                print("FAILED   %s: sqt_bench failed (exit %d): %s"
                      % (summary(c), p.returncode, p.stderr.strip()[:200]))
                continue
            with open(os.path.join(tmp, files[0])) as f:
                new = json.load(f)
        diffs, notes = compare(run["sim"]["models"], new["runs"][0]["sim"]["models"])
        if diffs:
            diff += 1
            print("DIFFERENT %s" % summary(c))
            for d in diffs:
                print("    " + d)
        else:
            same += 1
            print("identical %s" % summary(c))
        for n in notes:
            print("    " + n)
    print("%d identical, %d different, %d skipped, %d failed" % (same, diff, skipped, failed))
    if failed:
        print("INCOMPLETE: %d runs could not be rerun (see FAILED above), so the check does not pass" % failed)
    return 0 if diff == 0 and failed == 0 and same > 0 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
