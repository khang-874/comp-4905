#pragma once
// The Point Cloud Library's octree (pcl::octree::OctreePointCloudSearch) behind a small interface, for the comparison
// in --mode kd. Only pcl_octree.cpp includes PCL, so its headers stay out of the other translation units.
//
// PCL has an octree and no quadtree. In 2D the points go in with z = 0, so each node uses 4 of its 8 child slots; that
// is how PCL's own users would index planar data. In 3D (D = 3) the octree is used as it was made to be. PCL points are float32, so coordinates are quantised to the top 24
// bits (x >> 8, exact in a float) before they go in, and queries are quantised the same way. See docs/findings.md.

#include <cstddef>
#include <memory>
#include <vector>

#include "sqt/point.hpp"

namespace sqt {

template <int D>
class PclOctreeT {
 public:
  // depth: levels of the octree (the leaf voxel is 2^(24 - depth) quantised units wide); 0 picks the depth that gives
  // about `leaf_points` points per leaf on uniform data (a leaf has 2^D children per level).
  PclOctreeT(const std::vector<Point<D>>& pts, int depth, std::size_t leaf_points);
  ~PclOctreeT();
  PclOctreeT(const PclOctreeT&) = delete;
  PclOctreeT& operator=(const PclOctreeT&) = delete;

  int depth() const;
  std::size_t points() const;        // points currently indexed
  double bytes_per_point() const;    // heap bytes of the octree and its point cloud, per indexed point

  // Exact nearest neighbour among the quantised points; returns the squared distance in quantised units, or -1.
  double nearest(const Point<D>& q) const;
  // PCL's approximate search (it only looks at the leaf voxel the query falls in).
  bool approx_nearest(const Point<D>& q) const;
  // PCL's cheapest lookup: is the leaf voxel the point falls in occupied (any point in it, not necessarily this one)?
  bool occupied(const Point<D>& q) const;
  // Points in the closed box / ball, as a count. The ball radius is in the original (unquantised) units.
  std::size_t box(const Box<D>& b) const;
  std::size_t ball(const Point<D>& c, double radius) const;

  // Updates. PCL has no call that removes one point, so erase finds the leaf, removes the point's index from it and
  // drops the voxel when it is empty; the cloud keeps the dead entry. insert appends a point to the cloud and the
  // octree. erase returns whether the point was there.
  bool erase(const Point<D>& p);
  void insert(const Point<D>& p);

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

using PclOctree = PclOctreeT<2>;
using PclOctree3 = PclOctreeT<3>;

}  // namespace sqt
