nanoflann 2.0.1 (BSD licence, see the header), copied from https://github.com/jlblancoc/nanoflann
(include/nanoflann.hpp). Used by `bench/kd_compare.cpp` and `bench/app_workload.cpp`, to compare the skip quadtree with an existing kd-tree.

Not edited by us. Checked 2026-11-24 against upstream: it is not byte-identical to the `2.0.1` tag (it differs by a
reordering of the fields of the internal node struct, with a comment about cache lines), but that change is present on
upstream's `master`, so the file is a snapshot of upstream taken between the 2.0.1 tag and today (its version macro
still reads 2.0.1). Treat "2.0.1" as the version macro, not the exact tagged release.
The upstream commit it matches was not recorded when it was copied and has not been identified; to pin it, find the
`master` commit whose `include/nanoflann.hpp` equals this file.
