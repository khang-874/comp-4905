// PCL octree adapter (see pcl_octree.hpp). The only file that includes PCL.

#include "pcl_octree.hpp"

#include <malloc.h>
#include <pcl/octree/octree_search.h>
#include <pcl/point_cloud.h>
#include <pcl/point_types.h>

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdio>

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
constexpr int kShift = 8;               // 32-bit coordinates -> 24-bit, exact in a float
constexpr float kDomain = 16777216.0f;  // 2^24
inline float qc(std::int64_t v) { return static_cast<float>(std::clamp<std::int64_t>(v, 0, kCoordMax) >> kShift); }
template <int D>
inline pcl::PointXYZ qp(const Point<D>& p) {
  return pcl::PointXYZ(qc(p[0]), qc(p[1]), D == 3 ? qc(p[D - 1]) : 0.0f);
}
}  // namespace

template <int D>
struct PclOctreeT<D>::Impl {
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

template <int D>
PclOctreeT<D>::PclOctreeT(const std::vector<Point<D>>& pts, int depth, std::size_t leaf_points) : impl_(new Impl) {
  const std::size_t n = pts.size();
  if (depth <= 0)
    depth =
        std::clamp(static_cast<int>(std::lround(std::log(double(n) / double(std::max<std::size_t>(leaf_points, 1))) /
                                                std::log(double(1 << D)))),
                   1, 23);
  impl_->depth = depth;
  impl_->cloud->reserve(2 * n);
  for (const auto& p : pts) impl_->cloud->push_back(qp<D>(p));
  const auto before = mallinfo2().uordblks;
  impl_->tree = std::make_unique<typename Impl::Tree>(kDomain / static_cast<float>(std::uint64_t{1} << depth));
  impl_->tree->defineBoundingBox(0.0, 0.0, 0.0, kDomain, kDomain, kDomain);
  impl_->tree->setInputCloud(impl_->cloud);
  impl_->tree->addPointsFromInputCloud();
  impl_->live = n;
  impl_->heap_bytes = double(mallinfo2().uordblks - before);  // the octree; the cloud is counted below
  impl_->heap_bytes += double(n * sizeof(pcl::PointXYZ));
}
template <int D>
PclOctreeT<D>::~PclOctreeT() = default;

template <int D>
int PclOctreeT<D>::depth() const {
  return impl_->depth;
}
template <int D>
std::size_t PclOctreeT<D>::points() const {
  return impl_->live;
}
template <int D>
double PclOctreeT<D>::bytes_per_point() const {
  return impl_->heap_bytes / double(std::max<std::size_t>(impl_->live, 1));
}

template <int D>
double PclOctreeT<D>::nearest(const Point<D>& q) const {
  auto& s = *impl_;
  s.idx.clear();
  s.d2.clear();
  if (s.tree->nearestKSearch(qp<D>(q), 1, s.idx, s.d2) < 1) return -1;
  return double(s.d2[0]);
}
template <int D>
bool PclOctreeT<D>::approx_nearest(const Point<D>& q) const {
  int i = -1;
  float d = 0;
  impl_->tree->approxNearestSearch(qp<D>(q), i, d);
  return i >= 0;
}
template <int D>
bool PclOctreeT<D>::occupied(const Point<D>& q) const {
  return impl_->tree->isVoxelOccupiedAtPoint(qp<D>(q));
}
template <int D>
std::size_t PclOctreeT<D>::box(const Box<D>& b) const {
  auto& s = *impl_;
  s.idx.clear();
  const Eigen::Vector3f lo(qc(b.lo[0]), qc(b.lo[1]), D == 3 ? qc(b.lo[D - 1]) : 0.0f),
      hi(qc(b.hi[0]), qc(b.hi[1]), D == 3 ? qc(b.hi[D - 1]) : 0.0f);
  return static_cast<std::size_t>(s.tree->boxSearch(lo, hi, s.idx));
}
template <int D>
std::size_t PclOctreeT<D>::ball(const Point<D>& c, double radius) const {
  auto& s = *impl_;
  s.idx.clear();
  s.d2.clear();
  return static_cast<std::size_t>(
      s.tree->radiusSearch(qp<D>(c), static_cast<double>(radius / double(1 << kShift)), s.idx, s.d2));
}

template <int D>
bool PclOctreeT<D>::erase(const Point<D>& p) {
  const pcl::PointXYZ q = qp<D>(p);
  auto* leaf = impl_->tree->findLeafAtPoint(q);
  if (!leaf) return false;
  auto& v = leaf->getPointIndicesVector();
  for (auto it = v.begin(); it != v.end(); ++it) {
    const auto& c = (*impl_->cloud)[static_cast<std::size_t>(*it)];
    if (c.x != q.x || c.y != q.y || c.z != q.z) continue;
    v.erase(it);
    if (v.empty()) impl_->tree->deleteVoxelAtPoint(q);  // the voxel is empty now: take the leaf out
    --impl_->live;
    return true;
  }
  return false;
}
template <int D>
void PclOctreeT<D>::insert(const Point<D>& p) {
  impl_->tree->addPointToCloud(qp<D>(p), impl_->cloud);
  ++impl_->live;
}

template class PclOctreeT<2>;
template class PclOctreeT<3>;

}  // namespace sqt
