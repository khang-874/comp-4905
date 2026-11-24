# Vendored headers for the PCL octree comparison

Only the headers that `bench/pcl_octree.cpp` pulls in (the closure reported by `g++ -MM`), so the build needs no
system PCL, Eigen or Boost and no root. Nothing here was edited except the two files named below.

| Part | Version | Source | Licence |
|---|---|---|---|
| `pcl/` (common, octree) | 1.14.1 | https://github.com/PointCloudLibrary/pcl, tag `pcl-1.14.1` | BSD-3-Clause, `LICENSE-PCL.txt` |
| `Eigen/` | 3.4.0 | https://gitlab.com/libeigen/eigen, tag `3.4.0` | MPL-2.0, `LICENSE-Eigen-MPL2.txt` |
| `boost/` (preprocessor, config, assert, core, mpl, type_traits, utility, ...) | 1.84.0 | https://github.com/boostorg, tag `boost-1.84.0` | Boost Software License, `LICENSE-Boost.txt` |

Hand-written, not from the PCL tree: `pcl/pcl_config.h` (CMake generates it in a real PCL build; this one sets
version 1.14.1, 32-bit signed indices) and `pcl/pcl_exports.h` (empty export macros).

PCL's `pcl::console::print` is defined in its console library, which is not vendored; `bench/pcl_octree.cpp`
defines a stub that prints to stderr.

To refresh: fetch the three sources at the tags above, compile `bench/pcl_octree.cpp` with the three include
roots, list the headers with `g++ -MM`, and copy each into this tree at its path relative to its include root.
