#!/usr/bin/env -S python3 -I
"""Turn NYC yellow-taxi pickup points (2014) into the CSV that `sqt_bench --csv` reads (docs/datasets.md).

    scripts/prepare_nyctaxi.py [--raw data/nyctaxi/raw] [--rows 2000000] [--out data/nyctaxi/nyctaxi-2m.csv]
                               [--fetch] [--jobs 4]

Standard library only. Deterministic: the same raw slices and options give the same bytes.

Source: NYC Open Data dataset gkne-dk5s, "2014 Yellow Taxi Trip Data" (165,114,361 trips, GPS pickup positions), through
the public SODA API. The whole table is 165 million rows, so --fetch downloads a time-stratified sample instead: for
each of the 365 days of 2014 the trips that start in one 18-minute window. The window of day d is slot (29 d mod 80) of
the 80 slots of a day, so over the year every time of day is covered about equally and no day is missing. One slice
file per day lands in --raw (resumable: an existing file is kept). Each row is (:id, longitude, latitude); :id is the
dataset's stable row id.

What the conversion does
- Cleaning: a row is dropped when a coordinate is missing or unparsable, is exactly 0 (the meter's "no fix" value), or
  lies outside the box lon in [-74.30, -73.65], lat in [40.45, 40.95] (the five boroughs, JFK, LaGuardia and Newark,
  with a margin; anything else is a bad fix, for example in the sea or at the equator).
- Projects (lat, lon) with Web Mercator exactly as prepare_geonames.py (square domain, north up, 2^32 grid), so one grid
  unit is about 1 cm at the equator and about 0.76 cm in New York.
- Orders the rows by splitmix64(first 8 bytes of sha256(:id)) and keeps the first --rows distinct cells; the first n rows
  are a uniform random subset of the cleaned rows and the subsets nest. A cell that two rows share is stored once (the
  first in that order): the skip quadtree stores a set (docs/decisions.md, 2026-11-20 real data).
- Writes `# sqt-grid 4294967296`, then one `x,y` line per point.
"""
import argparse
import concurrent.futures
import csv
import datetime
import hashlib
import heapq
import math
import os
import sys
import time
import urllib.parse
import urllib.request

BASE = "https://data.cityofnewyork.us/resource/gkne-dk5s.csv"
GRID = 1 << 32
MAX_LAT = 85.0511287798
MASK = (1 << 64) - 1
LON_LO, LON_HI, LAT_LO, LAT_HI = -74.30, -73.65, 40.45, 40.95
SLOT_MIN, SLOTS = 18, 80


def splitmix64(z):
    z = (z + 0x9E3779B97F4A7C15) & MASK
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK
    return z ^ (z >> 31)


def project(lat, lon):
    lat = max(-MAX_LAT, min(MAX_LAT, lat))
    u = (lon + 180.0) / 360.0
    v = 0.5 + math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / (2 * math.pi)
    clamp = lambda t: min(GRID - 1, max(0, int(t * GRID)))
    return clamp(u), clamp(v)


def day_window(d):
    start = datetime.datetime(2014, 1, 1) + datetime.timedelta(days=d, minutes=SLOT_MIN * ((29 * d) % SLOTS))
    end = start + datetime.timedelta(minutes=SLOT_MIN) - datetime.timedelta(seconds=1)
    return start.isoformat(), end.isoformat()


def fetch_day(raw, d):
    path = os.path.join(raw, f"day-{d:03d}.csv")
    if os.path.exists(path):
        return path
    lo, hi = day_window(d)
    q = urllib.parse.urlencode({
        "$select": ":id,pickup_longitude,pickup_latitude",
        "$where": f"pickup_datetime between '{lo}' and '{hi}'",
        "$order": ":id",
        "$limit": "50000",
    })
    for attempt in range(6):
        try:
            with urllib.request.urlopen(BASE + "?" + q, timeout=180) as r:  # a plain GET: no identifying headers
                body = r.read()
            if not body.startswith(b'":id"'):
                raise IOError("unexpected response")
            with open(path + ".part", "wb") as f:
                f.write(body)
            os.replace(path + ".part", path)
            return path
        except Exception as e:  # network hiccup or throttling: wait and retry
            print(f"day {d}: {e}; retry {attempt + 1}", file=sys.stderr)
            time.sleep(10 * (attempt + 1))
    sys.exit(f"day {d}: giving up")


def rows(raw):
    for name in sorted(os.listdir(raw)):
        if not name.endswith(".csv"):
            continue
        with open(os.path.join(raw, name), newline="", encoding="utf-8") as f:
            rd = csv.reader(f)
            next(rd, None)
            for rec in rd:
                if len(rec) < 3:
                    continue
                try:
                    lon, lat = float(rec[1]), float(rec[2])
                except ValueError:
                    continue
                yield rec[0], lon, lat


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--raw", default="data/nyctaxi/raw")
    ap.add_argument("--rows", type=int, default=2000000, help="distinct points to write (default 2,000,000)")
    ap.add_argument("--out", default="data/nyctaxi/nyctaxi-2m.csv")
    ap.add_argument("--fetch", action="store_true", help="download the 365 daily slices that are missing")
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()

    if a.fetch:
        os.makedirs(a.raw, exist_ok=True)
        with concurrent.futures.ThreadPoolExecutor(a.jobs) as ex:
            for i, _ in enumerate(ex.map(lambda d: fetch_day(a.raw, d), range(365))):
                if i % 20 == 0:
                    print(f"fetched {i + 1}/365 slices", file=sys.stderr)
    if not os.path.isdir(a.raw) or not any(n.endswith(".csv") for n in os.listdir(a.raw)):
        sys.exit(f"no slices in {a.raw} (use --fetch, or see docs/datasets.md)")

    total = dropped = 0

    def keyed():
        nonlocal total, dropped
        for rid, lon, lat in rows(a.raw):
            total += 1
            if lon == 0 or lat == 0 or not (LON_LO <= lon <= LON_HI and LAT_LO <= lat <= LAT_HI):
                dropped += 1
                continue
            h = int.from_bytes(hashlib.sha256(rid.encode()).digest()[:8], "little")
            yield splitmix64(h), rid, lat, lon

    best = heapq.nsmallest(int(a.rows * 1.2) + 1000, keyed())
    seen, out = set(), []
    for _, _, lat, lon in best:
        c = project(lat, lon)
        if c in seen:
            continue
        seen.add(c)
        out.append(c)
        if len(out) == a.rows:
            break
    if len(out) < a.rows:
        sys.exit(f"only {len(out)} distinct points among {total - dropped} clean rows; ask for fewer rows")
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    with open(a.out, "w", newline="\n") as f:
        f.write(f"# sqt-grid {GRID}\n")
        for x, y in out:
            f.write(f"{x},{y}\n")
    print(f"read {total} rows, dropped {dropped}; wrote {len(out)} distinct points to {a.out}", file=sys.stderr)


if __name__ == "__main__":
    main()
