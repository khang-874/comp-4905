// The PCL octree wrapper against brute force on the quantised points: nearest neighbour, box, ball, erase, insert.

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <random>
#include <vector>

#include "pcl_octree.hpp"

using namespace sqt;

static int failures = 0;
#define CHECK(cond)                                               \
  do {                                                            \
    if (!(cond)) {                                                \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      ++failures;                                                 \
    }                                                             \
  } while (0)

static double q(std::int64_t v) { return double(v >> 8); }

int main() {
  std::mt19937_64 rng(7);
  std::vector<Point<2>> pts;
  for (int i = 0; i < 3000; ++i) pts.push_back({Coord(rng() >> 32), Coord(rng() >> 32)});
  PclOctree o(pts, 0, 8);
  CHECK(o.points() == pts.size());
  CHECK(o.depth() >= 1);
  CHECK(o.bytes_per_point() > 16);

  std::vector<Point<2>> live = pts;
  auto brute_box = [&](const Box<2>& b) {
    std::size_t c = 0;
    for (const auto& p : live)
      c += q(p[0]) >= q(b.lo[0]) && q(p[0]) <= q(b.hi[0]) && q(p[1]) >= q(b.lo[1]) && q(p[1]) <= q(b.hi[1]);
    return c;
  };
  auto brute_ball = [&](const Point<2>& c, double r) {
    std::size_t k = 0;
    for (const auto& p : live) k += std::hypot(q(p[0]) - q(c[0]), q(p[1]) - q(c[1])) <= r / 256.0;
    return k;
  };
  auto brute_nn = [&](const Point<2>& c) {
    double best = 1e300;
    for (const auto& p : live) best = std::min(best, std::pow(q(p[0]) - q(c[0]), 2) + std::pow(q(p[1]) - q(c[1]), 2));
    return best;
  };
  auto check_queries = [&]() {
    for (int i = 0; i < 100; ++i) {
      Point<2> c = {Coord(rng() >> 32), Coord(rng() >> 32)};
      Box<2> b;
      const std::int64_t w = std::int64_t(rng() >> 36) << 4;
      for (int d = 0; d < 2; ++d) {
        b.lo[d] = std::max<std::int64_t>(0, std::int64_t(c[d]) - w);
        b.hi[d] = std::min<std::int64_t>(kCoordMax, std::int64_t(c[d]) + w);
      }
      CHECK(o.box(b) == brute_box(b));
      const double r = double(w);
      CHECK(o.ball(c, r) >= brute_ball(c, r * 0.999) && o.ball(c, r) <= brute_ball(c, r * 1.001));
      const double d2 = o.nearest(c), want = brute_nn(c);
      CHECK(std::abs(d2 - want) <= 1e-3 * want + 1e-3);
      CHECK(o.approx_nearest(c));
    }
  };
  check_queries();
  for (const auto& p : pts) CHECK(o.occupied(p));

  // 1500 erase-insert pairs
  std::shuffle(live.begin(), live.end(), rng);
  for (int k = 0; k < 1500; ++k) {
    CHECK(o.erase(live[k]));
    Point<2> f = {Coord(rng() >> 32), Coord(rng() >> 32)};
    o.insert(f);
    live[k] = f;
  }
  CHECK(o.points() == live.size());
  check_queries();

  if (failures) {
    std::printf("%d failures\n", failures);
    return 1;
  }
  std::printf("pcl octree tests passed\n");
  return 0;
}
