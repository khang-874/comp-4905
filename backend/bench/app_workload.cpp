// Two applications on one point set: the tower32 skip quadtree against nanoflann's kd-tree (sqt_bench --mode app).
//  - the kd-tree's home: nearest neighbour of new points (a nearest-neighbour join) and eps-neighbourhoods of stored
//    points (the region query of DBSCAN), eps chosen so a neighbourhood holds about 10 or 100 points;
//  - the quadtree's home: map windows (viewports, 16:9) returning about 100 to 10,000 points, heat maps (a 32 x 32 grid
//    of count queries over a window), and points that move (erase + insert of a nearby position), then windows and
//    nearest neighbours on the changed structures.
// Everything is untraced and runs in a Release build. The parameters (result counts, grid, move radius) are fixed
// here, not tuned; docs/findings.md (when written) and docs/datasets.md say how the data was made.

#include <sched.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <nanoflann.hpp>
#include <set>
#include <stdexcept>
#include <unordered_set>

#include "bench_measure.hpp"
#include "experiment.hpp"
#include "perf_counters.hpp"
#include "sqt/compact32_quadtree.hpp"

namespace sqt {
namespace {

using namespace benchutil;
constexpr int D = 2;
using json = nlohmann::json;

struct KdData {
  std::vector<std::array<double, 2>> pts;
  std::size_t kdtree_get_point_count() const { return pts.size(); }
  double kdtree_get_pt(std::size_t i, std::size_t d) const { return pts[i][d]; }
  template <class B>
  bool kdtree_get_bbox(B&) const {
    return false;
  }
};
using Metric = nanoflann::L2_Simple_Adaptor<double, KdData>;
using KdStatic = nanoflann::KDTreeSingleIndexAdaptor<Metric, KdData, 2>;
using KdDynamic = nanoflann::KDTreeSingleIndexDynamicAdaptor<Metric, KdData, 2>;
using Sqt = Tower32SkipQuadtree<D, NullTracer>;

constexpr double kAspect = 16.0 / 9.0;   // a screen
constexpr int kHeatGrid = 32;            // cells per side of a heat map
constexpr double kMoveRadius = 2e-4;     // a moved point lands within this fraction of the domain, per axis
constexpr double kMinFrac = 1e-7;        // smallest window or radius tried when calibrating
using Result = std::vector<nanoflann::ResultItem<std::uint32_t, double>>;

template <class Kd>
std::size_t kd_box(const Kd& kd, const Box<D>& b, std::vector<std::uint32_t>& out) {
  typename Kd::BoundingBox bb;
  for (int d = 0; d < D; ++d) {
    bb[d].low = double(b.lo[d]);
    bb[d].high = double(b.hi[d]);
  }
  nanoflann::BoxResultSet<std::uint32_t> rs(out);
  return kd.findWithinBox(rs, bb);
}
template <class Kd>
std::size_t kd_ball(const Kd& kd, const Point<D>& c, double r, Result& out) {
  const double q[2] = {double(c[0]), double(c[1])};
  nanoflann::RadiusResultSet<double, std::uint32_t> rs(r * r, out);
  kd.findNeighbors(rs, q, nanoflann::SearchParameters(0, false));
  return rs.size();
}
template <class Kd>
std::size_t kd_nn(const Kd& kd, const Point<D>& c, double* dist2 = nullptr) {
  const double q[2] = {double(c[0]), double(c[1])};
  std::uint32_t idx = 0;
  double d2 = 0;
  nanoflann::KNNResultSet<double, std::uint32_t> rs(1);
  rs.init(&idx, &d2);
  kd.findNeighbors(rs, q, nanoflann::SearchParameters(0.0f));
  if (dist2) *dist2 = d2;
  return rs.size();
}

double dist2(const Point<D>& a, const Point<D>& b) {
  double s = 0;
  for (int d = 0; d < D; ++d) {
    const double t = double(a[d]) - double(b[d]);
    s += t * t;
  }
  return s;
}

// Smallest size s (a fraction of the domain, log scale) at which the median of count_at(s) reaches `target`.
template <class F>
double calibrate(F&& median_count_at, double target) {
  double lo = std::log(kMinFrac), hi = 0.0;
  for (int i = 0; i < 28; ++i) {
    const double mid = 0.5 * (lo + hi);
    (median_count_at(std::exp(mid)) < target ? lo : hi) = mid;
  }
  return std::exp(0.5 * (lo + hi));
}

std::string fmt(double v) {
  char b[32];
  std::snprintf(b, sizeof(b), "%.3g", v);
  return b;
}

// Queries to run for a scenario whose queries return about `mean` results: about 2e7 results in all.
std::size_t query_count(double mean) { return static_cast<std::size_t>(std::clamp(2e7 / (mean + 30), 40.0, 2000.0)); }

}  // namespace

json run_app(const RunConfig& cfg, int pin_cpu) {
  if (pin_cpu >= 0) {
    cpu_set_t set;
    CPU_ZERO(&set);
    CPU_SET(pin_cpu, &set);
    sched_setaffinity(0, sizeof(set), &set);
  }
  const std::size_t n = cfg.n;
  if (n < 1000) throw std::invalid_argument("the application workloads need at least 1000 points");
  RunConfig pool_cfg = cfg;
  if (cfg.dist != "csv") pool_cfg.n = 3 * n;
  // The first n distinct points are stored; the next n are held out as the query points of the nearest-neighbour
  // join. For a csv file in the order prepare_geonames.py writes, both are uniform random subsets of the dump.
  std::vector<Point<D>> all;
  {
    std::set<Point<D>> seen;
    for (const auto& p : make_points<D>(pool_cfg))
      if (seen.insert(p).second) {
        all.push_back(p);
        if (all.size() == 2 * n) break;
      }
    if (all.size() < 2 * n)
      throw std::invalid_argument("the application workloads need 2 * n distinct points (n stored, n held out); got " +
                                  std::to_string(all.size()));
  }
  const std::vector<Point<D>> pts(all.begin(), all.begin() + static_cast<std::ptrdiff_t>(n));
  const std::vector<Point<D>> heldout(all.begin() + static_cast<std::ptrdiff_t>(n), all.end());
  KdData data;
  for (const auto& p : pts) data.pts.push_back({double(p[0]), double(p[1])});

  PerfCounters pc;
  json rows = json::array();
  auto alloc = make_allocator("arena", sizeof(Sqt::Node), 4 * all.size(), cfg.seed);
  NullTracer tracer;
  Sqt tree(*alloc, tracer, cfg.seed);
  tree.set_overlay(cfg.overlay && cfg.shortcut);
  tree.bulk_build(pts);
  KdStatic kd(2, data, nanoflann::KDTreeSingleIndexAdaptorParams(cfg.kd_leaf));
  std::vector<std::uint32_t> kbox;
  Result kball;
  std::vector<Point<D>> sout;
  const auto centres = generate_queries<D>("data", pts, 2000, cfg.seed + 21);  // map users look where the data is
  const std::vector<Point<D>> sample(centres.begin(), centres.begin() + 200);

  auto med_box = [&](auto&& count_for) {
    return [&, count_for](double s) {
      std::vector<double> v;
      for (const auto& c : sample) v.push_back(double(count_for(c, s)));
      return median(v);
    };
  };
  auto window = [&](const Point<D>& c, double s) { return window_around<D>(c, s, s / kAspect); };

  // ---- kd-tree's home 1: nearest neighbour of new points (the held-out ones), exact
  {
    const std::size_t q = std::min<std::size_t>(20000, n);
    int mismatch = 0;
    for (std::size_t i = 0; i < 50; ++i) {
      double d2 = 0;
      kd_nn(kd, heldout[i], &d2);
      auto r = tree.approx_nn(heldout[i], 0.0);
      mismatch += !r || dist2(*r, heldout[i]) != d2;
    }
    json a = row("nn join", "nearest stored point of a new point", "sqt", "eps 0",
                 measure(pc, q, [&](std::size_t i) { return tree.approx_nn(heldout[i], 0.0) ? 1u : 0u; }), q);
    a["mismatch"] = mismatch;
    rows.push_back(a);
    rows.push_back(row("nn join", "nearest stored point of a new point", "kd", "exact",
                       measure(pc, q, [&](std::size_t i) { return kd_nn(kd, heldout[i]); }), q));
  }

  // ---- kd-tree's home 2: eps-neighbourhoods of stored points (DBSCAN's region query; the point itself is counted)
  for (double target : {10.0, 100.0}) {
    const double s = calibrate(
        med_box([&](const Point<D>& c, double f) { return kd_ball(kd, c, f * double(kCoordMax), kball); }), target);
    const double r = s * double(kCoordMax);
    const std::string name = "eps-neighbourhood, about " + std::to_string(static_cast<int>(target)) + " points";
    double probe = 0;
    for (int i = 0; i < 20; ++i) probe += double(kd_ball(kd, centres[i], r, kball)) / 20;
    const std::size_t q = std::min(query_count(probe), centres.size());
    int mismatch = 0;
    for (std::size_t i = 0; i < 50; ++i) {
      sout.clear();
      mismatch += tree.approx_range_ball(centres[i], r, 0.0, &sout) != kd_ball(kd, centres[i], r, kball);
    }
    json a = row("eps-neighbourhood", name, "sqt", "eps 0, listing",
                 measure(pc, q,
                         [&](std::size_t i) {
                           sout.clear();
                           return tree.approx_range_ball(centres[i], r, 0.0, &sout);
                         }),
                 q);
    a["mismatch"] = mismatch;
    a["radius_frac"] = s;
    rows.push_back(a);
    json b = row("eps-neighbourhood", name, "kd", "exact, listing",
                 measure(pc, q, [&](std::size_t i) { return kd_ball(kd, centres[i], r, kball); }), q);
    b["radius_frac"] = s;
    rows.push_back(b);
  }

  // ---- quadtree's home 1: map windows
  double side_1000 = 0;
  for (double target : {100.0, 1000.0, 10000.0}) {
    const double s = calibrate(med_box([&](const Point<D>& c, double f) { return kd_box(kd, window(c, f), kbox); }),
                               target);
    if (target == 1000.0) side_1000 = s;
    const std::string name = "map window, about " + std::to_string(static_cast<int>(target)) + " points";
    double probe = 0;
    for (int i = 0; i < 20; ++i) probe += double(kd_box(kd, window(centres[i], s), kbox)) / 20;
    const std::size_t q = std::min(query_count(probe), centres.size());
    std::vector<Box<D>> boxes;
    for (std::size_t i = 0; i < q; ++i) boxes.push_back(window(centres[i], s));
    int mismatch = 0;
    for (std::size_t i = 0; i < std::min<std::size_t>(q, 50); ++i) {
      sout.clear();
      mismatch += tree.approx_range(boxes[i], 0.0, &sout) != kd_box(kd, boxes[i], kbox);
    }
    for (double eps : {0.0, 0.1}) {
      json a = row("window", name, "sqt", "eps " + fmt(eps) + ", listing",
                   measure(pc, q,
                           [&](std::size_t i) {
                             sout.clear();
                             return tree.approx_range(boxes[i], eps, &sout);
                           }),
                   q);
      if (eps == 0) a["mismatch"] = mismatch;
      a["side_frac"] = s;
      rows.push_back(a);
    }
    json b = row("window", name, "kd", "exact, listing",
                 measure(pc, q, [&](std::size_t i) { return kd_box(kd, boxes[i], kbox); }), q);
    b["side_frac"] = s;
    rows.push_back(b);
  }

  // ---- quadtree's home 2: heat maps, a count in every cell of a g x g grid over a window. The kd-tree has no
  // counting query in nanoflann, so it lists each cell's points and counts them.
  for (double target : {1000.0, 30000.0}) {
    const double s = calibrate(med_box([&](const Point<D>& c, double f) { return kd_box(kd, window(c, f), kbox); }),
                               target);
    const std::string name = "heat map " + std::to_string(kHeatGrid) + "x" + std::to_string(kHeatGrid) + ", about " +
                             std::to_string(static_cast<int>(target)) + " points";
    const std::size_t q = std::min<std::size_t>(query_count(target) / 4 + 10, centres.size());
    std::vector<std::vector<Box<D>>> maps;
    for (std::size_t i = 0; i < q; ++i) {
      const Box<D> w = window(centres[i], s);
      if (w.hi[0] - w.lo[0] + 1 < kHeatGrid || w.hi[1] - w.lo[1] + 1 < kHeatGrid) continue;
      maps.push_back(heatmap_cells<D>(w, kHeatGrid));
    }
    if (maps.empty()) continue;
    const std::size_t m = maps.size();
    int mismatch = 0;
    for (std::size_t i = 0; i < std::min<std::size_t>(m, 20); ++i)
      for (const auto& c : maps[i]) mismatch += tree.approx_range(c, 0.0) != kd_box(kd, c, kbox);
    for (double eps : {0.0, 0.1}) {
      json a = row("heat map", name, "sqt", "eps " + fmt(eps) + ", counts",
                   measure(pc, m,
                           [&](std::size_t i) {
                             std::size_t total = 0;
                             for (const auto& c : maps[i]) total += tree.approx_range(c, eps);
                             return total;
                           }),
                   m);
      if (eps == 0) a["mismatch"] = mismatch;
      a["side_frac"] = s;
      a["cells"] = kHeatGrid * kHeatGrid;
      rows.push_back(a);
    }
    json b = row("heat map", name, "kd", "exact, lists each cell",
                 measure(pc, m,
                         [&](std::size_t i) {
                           std::size_t total = 0;
                           for (const auto& c : maps[i]) total += kd_box(kd, c, kbox);
                           return total;
                         }),
                 m);
    b["side_frac"] = s;
    b["cells"] = kHeatGrid * kHeatGrid;
    rows.push_back(b);
  }

  // ---- quadtree's home 3: points that move. n / 4 distinct points each move to a nearby position (erase + insert;
  // the kd-tree is the logarithmic forest, as in --mode kd), then windows and nearest neighbours on what is left.
  {
    const std::size_t pairs = n / 4;
    const auto radius = static_cast<std::int64_t>(kMoveRadius * double(kCoordMax));
    std::mt19937_64 rng(cfg.seed + 3000);
    std::vector<std::size_t> order(n);
    for (std::size_t i = 0; i < n; ++i) order[i] = i;
    std::shuffle(order.begin(), order.end(), rng);
    auto key = [](const Point<D>& p) { return (std::uint64_t(p[0]) << 32) | p[1]; };
    std::unordered_set<std::uint64_t> live_keys;
    for (const auto& p : pts) live_keys.insert(key(p));
    std::vector<Point<D>> live = pts, target(pairs);
    for (std::size_t k = 0; k < pairs; ++k) {
      Point<D> old = live[order[k]], q = old;
      for (int tries = 0; tries < 20 && live_keys.count(key(q)); ++tries) q = moved_point<D>(old, radius, rng);
      if (live_keys.count(key(q))) throw std::invalid_argument("could not find a free position for a moved point");
      live_keys.erase(key(old));
      live_keys.insert(key(q));
      target[k] = q;
    }
    data.pts.reserve(n + pairs);
    KdDynamic dyn(2, data);
    std::vector<std::uint32_t> kdid(n);
    for (std::size_t i = 0; i < n; ++i) kdid[i] = static_cast<std::uint32_t>(i);
    auto t0 = Clock::now();
    for (std::size_t k = 0; k < pairs; ++k) {
      tree.erase(live[order[k]]);
      tree.insert(target[k]);
    }
    const double sq_ns = since_ms(t0) * 1e6 / double(2 * pairs);
    t0 = Clock::now();
    for (std::size_t k = 0; k < pairs; ++k) {
      dyn.removePoint(kdid[order[k]]);
      data.pts.push_back({double(target[k][0]), double(target[k][1])});
      const auto id = static_cast<std::uint32_t>(data.pts.size() - 1);
      dyn.addPoints(id, id);
      kdid[order[k]] = id;
    }
    const double kd_ns = since_ms(t0) * 1e6 / double(2 * pairs);
    for (std::size_t k = 0; k < pairs; ++k) live[order[k]] = target[k];
    json a = {{"group", "moves"},
              {"what", "points move (erase + insert), n / 4 of them"},
              {"queries", 2 * pairs},
              {"detail", "ns per update, each point moves up to " + fmt(kMoveRadius) + " of the domain"}};
    json b = a;
    a["structure"] = "sqt";
    a["ns_per_op"] = sq_ns;
    b["structure"] = "kd";
    b["detail"] = "logarithmic forest, " + b["detail"].get<std::string>();
    b["ns_per_op"] = kd_ns;
    rows.push_back(a);
    rows.push_back(b);

    // nanoflann's forest has no box query, so windows after the moves use a kd-tree rebuilt from the live points, which
    // is what a map application would do; its rebuild time is a row. Nearest neighbours use both kd-trees.
    KdData data2;
    for (const auto& p : live) data2.pts.push_back({double(p[0]), double(p[1])});
    auto t1 = Clock::now();
    KdStatic kd2(2, data2, nanoflann::KDTreeSingleIndexAdaptorParams(cfg.kd_leaf));
    const double kd_rebuild_ms = since_ms(t1);
    json rb = {{"group", "after moves"}, {"what", "rebuild from the live points"}, {"detail", "ms"}, {"queries", 0}};
    json rbk = rb;
    rb["structure"] = "sqt";
    rb["detail"] = "ms, rebuild() with bulk_build";
    rbk["structure"] = "kd";
    rbk["detail"] = "ms, static rebuild";
    rbk["ns_per_op"] = kd_rebuild_ms * 1e6;

    const auto live_centres = generate_queries<D>("data", live, 2000, cfg.seed + 22);
    double probe = 0;
    for (int i = 0; i < 20; ++i) probe += double(kd_box(kd2, window(live_centres[i], side_1000), kbox)) / 20;
    const std::size_t q = std::min(query_count(probe), live_centres.size());
    std::vector<Box<D>> boxes;
    for (std::size_t i = 0; i < q; ++i) boxes.push_back(window(live_centres[i], side_1000));
    int mismatch = 0;
    for (std::size_t i = 0; i < std::min<std::size_t>(q, 50); ++i) {
      sout.clear();
      mismatch += tree.approx_range(boxes[i], 0.0, &sout) != kd_box(kd2, boxes[i], kbox);
    }
    const std::string name = "map window, about 1000 points, after the moves";
    json w = row("after moves", name, "sqt", "eps 0, listing, tree as moved",
                 measure(pc, q,
                         [&](std::size_t i) {
                           sout.clear();
                           return tree.approx_range(boxes[i], 0.0, &sout);
                         }),
                 q);
    w["mismatch"] = mismatch;
    w["side_frac"] = side_1000;
    rows.push_back(w);
    json x = row("after moves", name, "kd", "exact, listing, rebuilt static tree",
                 measure(pc, q, [&](std::size_t i) { return kd_box(kd2, boxes[i], kbox); }), q);
    x["side_frac"] = side_1000;
    rows.push_back(x);

    const std::size_t qn = std::min<std::size_t>(20000, n);
    rows.push_back(row("after moves", "nearest stored point of a new point", "sqt", "eps 0, tree as moved",
                       measure(pc, qn, [&](std::size_t i) { return tree.approx_nn(heldout[i], 0.0) ? 1u : 0u; }), qn));
    rows.push_back(row("after moves", "nearest stored point of a new point", "kd", "logarithmic forest",
                       measure(pc, qn, [&](std::size_t i) { return kd_nn(dyn, heldout[i]); }), qn));
    rows.push_back(row("after moves", "nearest stored point of a new point", "kd", "rebuilt static tree",
                       measure(pc, qn, [&](std::size_t i) { return kd_nn(kd2, heldout[i]); }), qn));
    t1 = Clock::now();
    tree.rebuild();
    rb["ns_per_op"] = since_ms(t1) * 1e6;
    rows.push_back(rb);
    rows.push_back(rbk);
  }

  return {{"rows", rows},
          {"n", n},
          {"kd_leaf", cfg.kd_leaf},
          {"pinned_cpu", pin_cpu},
          {"source", cfg.dist == "csv" ? "csv" : cfg.dist},
          {"heat_grid", kHeatGrid},
          {"window_aspect", kAspect},
          {"move_radius_frac", kMoveRadius}};
}

}  // namespace sqt
