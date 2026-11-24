#include "pcl_octree.hpp"

#include <malloc.h>

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <pcl/octree/octree_search.h>
#include <pcl/point_cloud.h>
#include <pcl/point_types.h>

// PCL's logging macros (PCL_ERROR and friends, used on error paths of the headers) call this function, which lives in
// PCL's console library. We do not link that library; print to stderr instead.
namespace pcl::console {
void print(VERBOSITY_LEVEL, const char* format, ...) {
  va_list ap;
  va_start(ap, format);
  std::vfprintf(stderr, format, ap);
  va_end(ap);
}
}  // namespace pcl::console

namespace sqt {

namespace {
constexpr int kShift = 8;                  // 32-bit coordinates -> 24-bit, exact in a float
constexpr float kDomain = 16777216.0f;     // 2^24
inline float qc(std::int64_t v) { return static_cast<float>(std::clamp<std::int64_t>(v, 0, kCoordMax) >> kShift); }
inline pcl::PointXYZ qp(const Point<2>& p) { return pcl::PointXYZ(qc(p[0]), qc(p[1]), 0.0f); }
}  // namespace

struct PclOctree::Impl {
  // findLeafAtPoint is protected in PCL; a point delete needs it (deleteVoxelAtPoint drops the whole voxel).
  struct Tree : pcl::octree::OctreePointCloudSearch<pcl::PointXYZ> {
    using pcl::octree::OctreePointCloudSearch<pcl::PointXYZ>::OctreePointCloudSearch;
    using pcl::octree::OctreePointCloudSearch<pcl::PointXYZ>::findLeafAtPoint;
  };
  pcl::PointCloud<pcl::PointXYZ>::Ptr cloud{new pcl::PointCloud<pcl::PointXYZ>};
  std::unique_ptr<Tree> tree;
  int depth = 0;
  std::size_t live = 0;
  double heap_bytes = 0;
  mutable std::vector<int> idx;
  mutable std::vector<float> d2;
};

PclOctree::PclOctree(const std::vector<Point<2>>& pts, int depth, std::size_t leaf_points) : impl_(new Impl) {
  const std::size_t n = pts.size();
  if (depth <= 0)
    depth = std::clamp(static_cast<int>(std::lround(std::log(double(n) / double(std::max<std::size_t>(leaf_points, 1))) /
                                                    std::log(4.0))),
                       1, 23);
  impl_->depth = depth;
  impl_->cloud->reserve(2 * n);
  for (const auto& p : pts) impl_->cloud->push_back(qp(p));
  const auto before = mallinfo2().uordblks;
  impl_->tree = std::make_unique<Impl::Tree>(kDomain / static_cast<float>(std::uint64_t{1} << depth));
  impl_->tree->defineBoundingBox(0.0, 0.0, 0.0, kDomain, kDomain, kDomain);
  impl_->tree->setInputCloud(impl_->cloud);
  impl_->tree->addPointsFromInputCloud();
  impl_->live = n;
  impl_->heap_bytes = double(mallinfo2().uordblks - before);  // the octree; the cloud is counted below
  impl_->heap_bytes += double(n * sizeof(pcl::PointXYZ));
}
PclOctree::~PclOctree() = default;

int PclOctree::depth() const { return impl_->depth; }
std::size_t PclOctree::points() const { return impl_->live; }
double PclOctree::bytes_per_point() const { return impl_->heap_bytes / double(std::max<std::size_t>(impl_->live, 1)); }

double PclOctree::nearest(const Point<2>& q) const {
  auto& s = *impl_;
  s.idx.clear();
  s.d2.clear();
  if (s.tree->nearestKSearch(qp(q), 1, s.idx, s.d2) < 1) return -1;
  return double(s.d2[0]);
}
bool PclOctree::approx_nearest(const Point<2>& q) const {
  int i = -1;
  float d = 0;
  impl_->tree->approxNearestSearch(qp(q), i, d);
  return i >= 0;
}
bool PclOctree::occupied(const Point<2>& q) const { return impl_->tree->isVoxelOccupiedAtPoint(qp(q)); }
std::size_t PclOctree::box(const Box<2>& b) const {
  auto& s = *impl_;
  s.idx.clear();
  const Eigen::Vector3f lo(qc(b.lo[0]), qc(b.lo[1]), 0.0f), hi(qc(b.hi[0]), qc(b.hi[1]), 0.0f);
  return static_cast<std::size_t>(s.tree->boxSearch(lo, hi, s.idx));
}
std::size_t PclOctree::ball(const Point<2>& c, double radius) const {
  auto& s = *impl_;
  s.idx.clear();
  s.d2.clear();
  return static_cast<std::size_t>(
      s.tree->radiusSearch(qp(c), static_cast<double>(radius / double(1 << kShift)), s.idx, s.d2));
}

bool PclOctree::erase(const Point<2>& p) {
  const pcl::PointXYZ q = qp(p);
  auto* leaf = impl_->tree->findLeafAtPoint(q);
  if (!leaf) return false;
  auto& v = leaf->getPointIndicesVector();
  for (auto it = v.begin(); it != v.end(); ++it) {
    const auto& c = (*impl_->cloud)[static_cast<std::size_t>(*it)];
    if (c.x != q.x || c.y != q.y) continue;
    v.erase(it);
    if (v.empty()) impl_->tree->deleteVoxelAtPoint(q);  // the voxel is empty now: take the leaf out
    --impl_->live;
    return true;
  }
  return false;
}
void PclOctree::insert(const Point<2>& p) {
  impl_->tree->addPointToCloud(qp(p), impl_->cloud);
  ++impl_->live;
}

}  // namespace sqt
