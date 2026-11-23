#!/usr/bin/env python3
"""Three altered copies of the NYC taxi points, to find what makes that set different (docs/findings.md, "Why the taxi
windows did not win"). Writes into data/nyctaxi/controls/ (gitignored), each with the `# sqt-grid 4294967296` header:

  scaled         the points stretched by one integer factor until the box around them fills the 2^32 grid
                 (same shape, same clusters, the 12 x 16 cell lattice of 1e-6 degree rounding kept)
  jitter         each point moved by a random offset inside its lattice step (lattice gone, same place and extent)
  scaled_jitter  both

Points that land on the same cell are dropped; the copies keep at least 2,000,000 - a few points, so run them with
--n 1000000 (the application workloads need 2n distinct points).

    python3 -I scripts/taxi_controls.py [--src data/nyctaxi/nyctaxi-2m.csv] [--out data/nyctaxi/controls]
"""
import argparse
import os
import random


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="data/nyctaxi/nyctaxi-2m.csv")
    ap.add_argument("--out", default="data/nyctaxi/controls")
    a = ap.parse_args()
    pts = []
    with open(a.src) as f:
        for line in f:
            if line.startswith("#") or not line.strip():
                continue
            x, y = line.split(",")
            pts.append((int(x), int(y)))
    x0 = min(p[0] for p in pts)
    y0 = min(p[1] for p in pts)
    side = max(max(p[0] for p in pts) - x0, max(p[1] for p in pts) - y0) + 1
    k = (2**32 - 1) // side
    rnd = random.Random(7)
    os.makedirs(a.out, exist_ok=True)

    def write(name, move):
        seen, rows = set(), []
        for x, y in pts:
            p = move(x, y)
            if p not in seen:
                seen.add(p)
                rows.append(p)
        assert max(max(p) for p in rows) < 2**32
        with open(os.path.join(a.out, name + ".csv"), "w") as o:
            o.write("# sqt-grid 4294967296\n")
            for x, y in rows:
                o.write(f"{x},{y}\n")
        print(f"{name}: {len(rows)} points (scale factor {k})")

    write("scaled", lambda x, y: ((x - x0) * k, (y - y0) * k))
    write("jitter", lambda x, y: (x + rnd.randrange(12), y + rnd.randrange(16)))
    write("scaled_jitter", lambda x, y: ((x - x0) * k + rnd.randrange(12 * k), (y - y0) * k + rnd.randrange(16 * k)))


if __name__ == "__main__":
    main()
