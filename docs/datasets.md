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

## NYC yellow-taxi pickups, 2014

| | |
|---|---|
| What | GPS pickup positions of yellow-taxi trips in New York City in 2014: one city, very dense along avenues and at airports, nothing outside the five boroughs |
| URL | NYC Open Data dataset `gkne-dk5s`, "2014 Yellow Taxi Trip Data", through the SODA API (`https://data.cityofnewyork.us/resource/gkne-dk5s.csv`); publisher: NYC Taxi and Limousine Commission (https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page). The TLC's own downloads are Parquet only (no standard-library reader), and the Chicago taxi table only has census-tract centroids as positions (a few hundred distinct values), so neither would do |
| Fetched | 2026-11-22, 365 plain GETs (no identifying headers), 4 to 10 in parallel, about 40 minutes. The dataset is historical and "published once" (last row update 2016-02) |
| Size | The table has 165,114,361 rows. Too large to take whole, so `--fetch` takes a time-stratified sample: for each day of 2014 the trips that start in one 18-minute window (slot 29 d mod 80 of the day's 80 slots, so all times of day are covered). That is 2,064,814 rows, 126,728,661 bytes of slice files in `data/nyctaxi/raw/` (one file per day, columns `:id`, longitude, latitude) |
| Licence | No licence field is set on the dataset. NYC Open Data's terms of use (https://www.nyc.gov/html/data/terms.html and the Open Data Law) make the data free to use and re-use, without restriction on purpose, "as is"; the data carry no personal fields (we fetch only the id and the pickup position). Credit "NYC Taxi and Limousine Commission (TLC), via NYC Open Data" wherever results with these points are shown. Check the terms again before redistributing the points themselves |
| Why this one | Real, public, and different in character from GeoNames: one dense city instead of the world (the whole set spans 0.18% of the domain per axis, about 55 km), points follow streets (lines and grids at the 1 m scale), a few huge hot spots (Midtown, JFK, LaGuardia), and the same location repeats on many days. Pickups are what map windows, heat maps and nearest-neighbour joins ("which stand is closest to this request") are used for |

### Conversion (`scripts/prepare_nyctaxi.py`)

1. Clean. A row is dropped when a coordinate is missing or unparsable, is exactly 0 (the meter's "no fix" value, the
   largest group), or lies outside lon in [-74.30, -73.65], lat in [40.45, 40.95] (five boroughs, JFK, LaGuardia, Newark
   with a margin; the rest are bad fixes at sea or off the map). 41,102 of 2,064,814 rows (2.0%) are dropped; 2,023,712
   remain.
2. Project with Web Mercator onto the 2^32 grid, exactly as for GeoNames (same function), floor to the cell. A grid unit is
   about 0.76 cm in New York; the points fill x in [0.29361, 0.29541], y in [0.62309, 0.62489] of the domain.
3. Order by splitmix64 of the first 8 bytes of sha256(`:id`), keep the first 2,000,000 distinct cells. Any prefix is a
   uniform random sample of the cleaned rows, and the samples nest, as for GeoNames. 23,712 rows (1.2%) repeat the cell of
   an earlier one and are dropped, so the file has exactly the 2,000,000 points that `--n 1000000` (1,000,000 stored
   plus 1,000,000 held out) needs and no more: this is the largest `--n` this sample supports. To go beyond it, fetch
   more windows (a wider window in `day_window`).
4. Write `# sqt-grid 4294967296`, then `x,y` per line.

Output used for the runs: `nyctaxi-2m.csv`, 2,000,000 points, 44,000,022 bytes, sha256
`dc9fcd80304bcfbf7f7a9e5465d5e1fe6f5fdc51e8737f15d58d8d9a82f72e93`; running the script again on the same slices gives the
same bytes. Because the sample depends on which windows were fetched (the `$where` clauses are in the script) and the
dataset is static, a re-download gives the same slices.

Application workloads on this set: `scripts/run_step3b.sh` (labels `geoapp nyctaxi n=<n> seed <s>`). Window and radius
sizes are calibrated per set to the result-count targets, so they shrink to a few hundred metres here. The move
workload's radius is 0.02% of the domain per axis, as for GeoNames: about 6 km on the ground at New York's latitude (8 km
at the equator), which is about 11% of this set's 55 km extent. A "move" here is a hop of a few neighbourhoods, not of a
few blocks; the constant is kept so both sets use the same rule and the same code.

## Your own file (the Compare with libraries tab)

The tab's runner accepts a CSV file of your own: two numeric columns (x, y) or three (x, y, z), comma, space or tab separated, an optional
header line. The first line of data fixes the dimension, and the run uses that many dimensions: a 3D file is never
projected onto 2D. The server (`bench/dataset.cpp`) refuses a line with another column count, a value that is not a finite number, fewer than 2,000 distinct points or more than 200 MB, and names the line.
It then writes the stored form to `data/uploads/<name>.csv`: repeated points dropped (counted in the summary), the rows
in a fixed shuffle (so `n` points means a random subset, as for the files above), the coordinates mapped onto the 2^32
grid with one scale factor for all axes (the shape of the data is kept; the file's units are lost) and the same first
line `# sqt-grid 4294967296` as the files above. A `# sqt-grid` line in an upload is ignored; presets keep
their own coordinates. Presets are the stored-form `*.csv` files directly in `data/` and one level down in its subdirectories
(`data/geonames/`, `data/nyctaxi/`, where the prepare scripts and `docker compose run --rm data` write them), except `uploads/`. A run needs `n` stored and `n` held-out points, so a file allows at most half its distinct
points per run. Nothing is downloaded by the page or the server; fetch public data yourself and upload it.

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
