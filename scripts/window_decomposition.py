#!/usr/bin/env python3
"""What a map-window query does on a point set, found by replaying it outside the tree (docs/findings.md, "Why the
taxi windows did not win").

For random windows (centred on stored points, 16:9) it finds the maximal quadtree cells that lie inside the window
("whole cells": what report_all answers) and prints, per window on average: the points reported, the cells the walk
visits, the whole cells, and the share of the reported points that sit in a whole cell the shortcut would answer from
the sorted arrays under each rule:

  domain     expects >= 8 points if the points were spread evenly over the 2^32 grid (the rule before 2026-11-22)
  occupied   the cells of that level that hold a point average >= 8 points (the rule since)
  any >= 8   the cell really holds at least 8 points (the most any rule could do)

    python3 -I scripts/window_decomposition.py CSV SIDE_FRAC [ASPECT]   SIDE_FRAC: the window side as a fraction of the
                                                                      domain (the `side_frac` of a geoapp row)
"""
import bisect
import random
import statistics
import sys

MIN = 8  # kScanMin


def spread(v):
    v &= 0xFFFFFFFF
    v = (v | (v << 16)) & 0x0000FFFF0000FFFF
    v = (v | (v << 8)) & 0x00FF00FF00FF00FF
    v = (v | (v << 4)) & 0x0F0F0F0F0F0F0F0F
    v = (v | (v << 2)) & 0x3333333333333333
    v = (v | (v << 1)) & 0x5555555555555555
    return v


def main():
    path, side_frac = sys.argv[1], float(sys.argv[2])
    aspect = float(sys.argv[3]) if len(sys.argv) > 3 else 16 / 9
    n = 1_000_000
    pts = []
    with open(path) as f:
        for line in f:
            if line[0] == "#":
                continue
            x, y = line.split(",")
            pts.append((int(x), int(y)))
            if len(pts) == n:
                break
    keys = sorted(spread(x) | spread(y) << 1 for x, y in pts)
    size = len(keys)
    occ = [len({k >> (2 * lv) for k in keys}) for lv in range(33)]  # cells holding a point, per level
    top = (1 << 32) - 1
    w = int(side_frac * top)
    h = int(w / aspect)
    rnd = random.Random(5)
    rows = []
    for _ in range(60):
        cx, cy = pts[rnd.randrange(n)]
        x0, x1 = max(0, cx - w // 2), min(top, cx + w // 2)
        y0, y1 = max(0, cy - h // 2), min(top, cy + h // 2)
        visited, whole, single = 0, [], 0
        stack = [(32, 0, 0)]
        while stack:
            k, ox, oy = stack.pop()
            side = 1 << k
            if ox > x1 or ox + side - 1 < x0 or oy > y1 or oy + side - 1 < y0:
                continue
            lo = spread(ox) | spread(oy) << 1
            a = bisect.bisect_left(keys, lo)
            c = bisect.bisect_right(keys, lo + (1 << (2 * k)) - 1, a) - a
            if c == 0:
                continue
            visited += 1
            if ox >= x0 and ox + side - 1 <= x1 and oy >= y0 and oy + side - 1 <= y1:
                whole.append((k, c))
            elif c == 1:
                single += 1
            else:
                half = side >> 1
                stack += [(k - 1, ox + dx, oy + dy) for dx in (0, half) for dy in (0, half)]
        total = sum(c for _, c in whole) + single
        by_domain = sum(c for k, c in whole if (size >> (2 * (32 - k))) >= MIN)
        by_occupied = sum(c for k, c in whole if size >= MIN * occ[k])
        by_count = sum(c for _, c in whole if c >= MIN)
        rows.append((total, visited, len(whole), by_domain / total, by_occupied / total, by_count / total, single))
    m = lambda i: statistics.mean(r[i] for r in rows)
    print(
        f"{path.split('/')[-1]:22s} points/window {m(0):7.0f}  cells visited {m(1):5.0f}  whole cells {m(2):4.0f}  "
        f"answered from arrays: domain rule {m(3):.2f}, occupied rule {m(4):.2f}, any cell >= {MIN}: {m(5):.2f}  "
        f"single-point leaves tested {m(6):.0f}"
    )


if __name__ == "__main__":
    main()
