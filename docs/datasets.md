# Real data sets

Raw data lives under `data/` (git-ignored, several hundred MB). Only the conversion script is committed, so every
number can be reproduced: `scripts/run_step3.sh` downloads and converts the data when `data/geonames/geonames-2m.csv`
is missing.

## GeoNames, all countries

| | |
|---|---|
| What | The GeoNames gazetteer: named places (cities, villages, mountains, rivers, buildings, ...) with latitude and longitude |
| URL | https://download.geonames.org/export/dump/allCountries.zip (dump of 2026-11-20; GeoNames updates it daily) |
| Fetched | 2026-11-20, one plain GET, no parameters or identifying headers |
| Size | 422,567,432 bytes; sha256 `4f9d8b0529cdd5179d7a0127d2a30b3e89ffc52b13b1678cec37e7a54b365e47` |
| Rows | 13,484,313 (284,575 of them repeat the latitude and longitude of an earlier row) |
| Licence | Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/), "as is"; see the dump's `readme.txt`. Credit "GeoNames, geonames.org" wherever results with these points are shown |
| Why this one | Real, public, large enough for 1,000,000 points and a held-out million, and strongly non-uniform (dense Europe, India, the eastern US, empty oceans and deserts). Places on a map are what map-window queries and heat maps are asked about. The smaller `cities500.zip` (about 200,000 places) is too small for 1,000,000 points. |

Because the dump changes daily, a later download gives a different file. The sha256 above identifies the one used.
`scripts/prepare_geonames.py` run on another dump still works; record its hash in the findings.

### Conversion (`scripts/prepare_geonames.py`)

1. Project (lat, lon) with Web Mercator: x = (lon + 180) / 360, y = 0.5 + ln(tan(pi/4 + lat/2)) / (2 pi), latitude clipped
   to +-85.0511. The domain is square and a window on screen is a square-ish window of the grid, as in map tiles.
   Distances are not metres: a degree of longitude covers fewer metres towards the poles and the grid stretches by
   1/cos(lat) to compensate, so a ball of the grid is an ellipse on the ground. Eps-neighbourhoods are in grid
   units, which is what both trees compute.
2. Scale to the 2^32 grid and take the cell that holds the point (floor). One grid unit is about 1 cm at the equator.
3. Order the rows by splitmix64(geonameid), keep the first 2,000,000 distinct cells. The order is a fixed shuffle, so any
   prefix of the file is a uniform random sample of the dump and the samples nest. `--n 100000` uses the first 100,000
   rows as the stored points; the next `n` rows are the held-out points of the nearest-neighbour join.
4. Write `# sqt-grid 4294967296`, then `x,y` per line. The first line makes `load_points_csv` use the numbers as
   grid coordinates; without it the loader rescales the bounding box to the whole domain, which would stretch the
   data in each axis separately.

Duplicate cells are stored once (`docs/decisions.md`, 2026-11-20 "Real data").

Output used for the runs: `geonames-2m.csv`, 2,000,000 points, 43,792,537 bytes, sha256
`c1359a5bef93df5cf32bef14595e70f76c9c68bf319008201aee0b5ea56578c5`, about 1 minute to make.

## The two application workloads (`sqt_bench --mode app`, `backend/bench/app_workload.cpp`)

Both trees are the ones of `--mode kd`: tower32 built by `bulk_build` and nanoflann (leaf size `--kd-leaf`, 20 in
`scripts/run_step3.sh`), untraced, Release. Each row says how many queries it is the median of. Sizes below are found per
data set by bisection on the kd-tree so the median result count of 200 sample queries reaches the target; they are
fixed once, not tuned. Queries are centred on stored points, except the nearest-neighbour join.

| Group | Application | Query |
|---|---|---|
| nn join | kd-tree's home | nearest stored point of each of 20,000 held-out points (exact) |
| eps-neighbourhood | kd-tree's home (DBSCAN region query) | all stored points within radius eps of a stored point, eps for about 10 and about 100 points; the point itself counts |
| window | quadtree's home | all points in a 16:9 window centred on a stored point, about 100, 1000 and 10,000 points; sqt at eps 0 and eps 0.1 |
| heat map | quadtree's home | a count in each cell of a 32 x 32 grid over such a window (about 1000 and 30,000 points). sqt counts without listing; nanoflann has no counting query, so the kd-tree lists each cell |
| moves | quadtree's home | n / 4 distinct points each move to a random position within 0.02% of the domain (about 8 km): erase + insert, ns per update; kd is nanoflann's logarithmic forest |
| after moves | quadtree's home | a 1000-point window on the moved sqt against a kd-tree rebuilt from the live points (the forest has no box query), nearest neighbour on the moved sqt, the forest and the rebuilt kd-tree, and the rebuild times of both |

A `mismatch` field counts, out of 50 sampled queries, those where the two trees disagree (counts for ranges, distance
for nearest neighbour); it must be 0. Hardware counters are `null` where the machine cannot read them
(`perf_event_paranoid`).

Known limits: one data set; the heat-map comparison is not symmetric (sqt counts, kd lists) and says so in the row;
a full DBSCAN or kNN join (k > 1) is not run, because the quadtree has only a 1-nearest-neighbour query; hardware
counters were not available where this was written.
