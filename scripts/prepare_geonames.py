#!/usr/bin/env -S python3 -I
"""Turn a GeoNames dump into the CSV that `sqt_bench --csv` reads (docs/datasets.md).

    scripts/prepare_geonames.py [--zip data/geonames/allCountries.zip] [--rows 1000000]
                                [--out data/geonames/geonames-1m.csv] [--download]

Standard library only. Deterministic: the same dump and options give the same bytes.

What it does
- Reads allCountries.txt (tab separated; column 0 geonameid, 4 latitude, 5 longitude) from the zip, or downloads the
  zip first with --download when it is absent. Pass the 13M-row dump, or a smaller one (cities500.zip, ...).
- Projects (lat, lon) with Web Mercator, so the domain is square and a map window is a square window: x grows east,
  y grows north, both in [0, 1) and then scaled to the 2^32 grid (latitude is clipped to +-85.0511). A point is the
  grid cell holding it.
- Orders the rows by splitmix64(geonameid) and keeps the first --rows distinct cells. The order is a fixed shuffle, so
  the first n rows of the file are a uniform random subset of the dump of size n, and the subsets nest: a run with
  `--n 100000` on this file uses the first 100,000 rows. A cell that two rows share is stored once (the first in that
  order): the skip quadtree stores a set (docs/decisions.md, 2026-11-20 real data).
- Writes `# sqt-grid 4294967296` as its first line, which tells load_points_csv that the numbers are already grid
  coordinates and must not be rescaled to the bounding box, then one `x,y` line per point.
"""
import argparse
import heapq
import io
import math
import os
import sys
import urllib.request
import zipfile

URL = "https://download.geonames.org/export/dump/allCountries.zip"
GRID = 1 << 32
MAX_LAT = 85.0511287798
MASK = (1 << 64) - 1


def splitmix64(z):
    z = (z + 0x9E3779B97F4A7C15) & MASK
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK
    return z ^ (z >> 31)


def project(lat, lon):
    """(lat, lon) in degrees -> integer cell (x, y) on the 2^32 grid, Web Mercator, north up."""
    lat = max(-MAX_LAT, min(MAX_LAT, lat))
    u = (lon + 180.0) / 360.0
    v = 0.5 + math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / (2 * math.pi)
    clamp = lambda t: min(GRID - 1, max(0, int(t * GRID)))
    return clamp(u), clamp(v)


def rows(zf):
    name = next(n for n in zf.namelist() if n.endswith(".txt") and "readme" not in n.lower())
    with zf.open(name) as raw:
        for line in io.TextIOWrapper(raw, encoding="utf-8", newline="\n"):
            f = line.split("\t", 6)
            if len(f) < 6:
                continue
            try:
                yield int(f[0]), float(f[4]), float(f[5])
            except ValueError:
                continue


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--zip", default="data/geonames/allCountries.zip")
    ap.add_argument("--rows", type=int, default=1000000, help="distinct points to write (default 1,000,000)")
    ap.add_argument("--out", default="data/geonames/geonames-1m.csv")
    ap.add_argument("--download", action="store_true", help="fetch the zip from geonames.org if it is missing")
    a = ap.parse_args()

    if not os.path.exists(a.zip):
        if not a.download:
            sys.exit(f"{a.zip} not found (use --download, or see docs/datasets.md)")
        os.makedirs(os.path.dirname(a.zip) or ".", exist_ok=True)
        print(f"downloading {URL}", file=sys.stderr)
        urllib.request.urlretrieve(URL, a.zip + ".part")  # a plain GET: no identifying headers or parameters
        os.replace(a.zip + ".part", a.zip)

    # Candidates: the rows with the smallest hashes, with slack for cells that repeat. Memory stays O(rows).
    keep = int(a.rows * 1.2) + 1000
    total = 0

    def keyed():
        nonlocal total
        with zipfile.ZipFile(a.zip) as zf:
            for gid, lat, lon in rows(zf):
                total += 1
                yield splitmix64(gid), gid, lat, lon

    best = heapq.nsmallest(keep, keyed())  # sorted by (hash, geonameid)
    seen, out = set(), []
    for _, _, lat, lon in best:
        x, y = project(lat, lon)
        if (x, y) in seen:
            continue
        seen.add((x, y))
        out.append((x, y))
        if len(out) == a.rows:
            break
    if len(out) < a.rows:
        sys.exit(f"only {len(out)} distinct points among {total} rows; ask for fewer rows")
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    with open(a.out, "w", newline="\n") as f:
        f.write(f"# sqt-grid {GRID}\n")
        for x, y in out:
            f.write(f"{x},{y}\n")
    print(f"read {total} rows; wrote {len(out)} distinct points to {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
