// The skip quadtree (tower32, built with bulk_build) against nanoflann's kd-tree, in wall time and hardware counters.
// Everything is untraced and runs in a Release build; see docs/findings.md for what was measured and how.

#include <sched.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <nanoflann.hpp>
#include <set>
#include <stdexcept>

#include "dataset.hpp"
#include "experiment.hpp"
#include "pcl_octree.hpp"
#include "perf_counters.hpp"
#include "sqt/compact32_quadtree.hpp"

namespace sqt {
namespace {

using Clock = std::chrono::steady_clock;
using json = nlohmann::json;

template <int D>
struct KdData {
  std::vector<std::array<double, D>> pts;
  std::size_t kdtree_get_point_count() const { return pts.size(); }
  double kdtree_get_pt(std::size_t i, std::size_t d) const { return pts[i][d]; }
  template <class B>
  bool kdtree_get_bbox(B&) const {
    return false;
  }
};
template <int D>
using Metric = nanoflann::L2_Simple_Adaptor<double, KdData<D>>;
template <int D>
using KdStatic = nanoflann::KDTreeSingleIndexAdaptor<Metric<D>, KdData<D>, D>;
// The logarithmic forest of static kd-trees. The newer incremental adaptor was far slower to update here (161 us per
// update at 80,000 points against 0.5 us), for a reason I did not track down, so it is not used.
template <int D>
using KdDynamic = nanoflann::KDTreeSingleIndexDynamicAdaptor<Metric<D>, KdData<D>, D>;
template <int D>
using Sqt = Tower32SkipQuadtree<D, NullTracer>;
template <int D>
using Tomb = Tombstone32SkipQuadtree<D, NullTracer>;

template <int D>
std::array<double, D> kd_point(const Point<D>& p) {
  std::array<double, D> a;
  for (int d = 0; d < D; ++d) a[d] = double(p[d]);
  return a;
}

double median(std::vector<double> v) {
  std::sort(v.begin(), v.end());
  return v.empty() ? 0 : (v.size() % 2 ? v[v.size() / 2] : 0.5 * (v[v.size() / 2 - 1] + v[v.size() / 2]));
}
double since_ms(Clock::time_point t0) { return std::chrono::duration<double, std::milli>(Clock::now() - t0).count(); }

struct Meas {
  double ns = 0, results = 0, l1 = -1, llc = -1;
};

// Runs f(0) .. f(q-1) three times after a warm-up; f returns the number of results. Medians over the passes.
template <class F>
Meas measure(PerfCounters& pc, std::size_t q, F&& f) {
  std::uint64_t sink = 0;
  for (std::size_t i = 0; i < std::max<std::size_t>(q / 10, 1); ++i) sink += f(i % q);
  std::vector<double> ns, l1, llc;
  double results = 0;
  for (int pass = 0; pass < 3; ++pass) {
    std::uint64_t total = 0;
    auto t0 = Clock::now();
    pc.start();
    for (std::size_t i = 0; i < q; ++i) total += f(i);
    pc.stop();
    ns.push_back(since_ms(t0) * 1e6 / double(q));
    results = double(total) / double(q);
    for (const auto& v : pc.read()) {
      if (!v.available) continue;
      if (v.name == "L1d-load-misses") l1.push_back(v.value / double(q));
      if (v.name == "LLC-load-misses") llc.push_back(v.value / double(q));
    }
    sink += total;
  }
  if (sink == 42) std::fprintf(stderr, " ");
  return {median(ns), results, l1.empty() ? -1 : median(l1), llc.empty() ? -1 : median(llc)};
}

json row(const char* group, const std::string& what, const char* structure, const std::string& detail, const Meas& m,
         std::size_t q) {
  json r = {{"group", group},   {"what", what},      {"structure", structure},
            {"detail", detail}, {"ns_per_op", m.ns}, {"results_per_op", m.results},
            {"queries", q}};
  r["L1d-load-misses"] = m.l1 < 0 ? json(nullptr) : json(m.l1);  // n/a, never 0
  r["LLC-load-misses"] = m.llc < 0 ? json(nullptr) : json(m.llc);
  return r;
}

// A box of width w and height h (fractions of the domain); in 3D the depth is the geometric mean of the two, so the
// volume is w * h * sqrt(w * h) and a cube when w == h.
template <int D>
Box<D> make_box(const Point<D>& c, double w, double h) {
  double half[D];
  for (int d = 0; d < D; ++d) half[d] = 0.5 * (d == 0 ? w : d == 1 ? h : std::sqrt(w * h)) * double(kCoordMax);
  Box<D> b;
  for (int d = 0; d < D; ++d) {
    b.lo[d] = std::max<std::int64_t>(0, static_cast<std::int64_t>(double(c[d]) - half[d]));
    b.hi[d] = std::min<std::int64_t>(kCoordMax, static_cast<std::int64_t>(double(c[d]) + half[d]));
  }
  return b;
}

// The kd-tree's views of the same queries.
template <int D, class Kd>
std::size_t kd_box(const Kd& kd, const Box<D>& b, std::vector<std::uint32_t>& out) {
  typename Kd::BoundingBox bb;
  for (int d = 0; d < D; ++d) {
    bb[d].low = double(b.lo[d]);
    bb[d].high = double(b.hi[d]);
  }
  nanoflann::BoxResultSet<std::uint32_t> rs(out);
  return kd.findWithinBox(rs, bb);
}
template <int D, class Kd>
std::size_t kd_ball(const Kd& kd, const Point<D>& c, double r,
                    std::vector<nanoflann::ResultItem<std::uint32_t, double>>& out) {
  const auto q = kd_point<D>(c);
  nanoflann::RadiusResultSet<double, std::uint32_t> rs(r * r, out);
  kd.findNeighbors(rs, q.data(), nanoflann::SearchParameters(0, false));
  return rs.size();
}
template <int D, class Kd>
std::size_t kd_nn(const Kd& kd, const Point<D>& c, float eps, double* dist = nullptr) {
  const auto q = kd_point<D>(c);
  std::uint32_t idx = 0;
  double d2 = 0;
  nanoflann::KNNResultSet<double, std::uint32_t> rs(1);
  rs.init(&idx, &d2);
  kd.findNeighbors(rs, q.data(), nanoflann::SearchParameters(eps));
  if (dist) *dist = d2;
  return rs.size();
}

// Queries to run for a scenario whose queries return about `mean` results: about 2e7 results in all.
std::size_t query_count(double mean) { return static_cast<std::size_t>(std::clamp(2e7 / (mean + 30), 40.0, 2000.0)); }

// The tombstone tree against tower32 on the same updates: the update rows ("sqt tombstone", one set per rebuild
// threshold of cfg.tomb_dead), and the nearest-neighbour and box queries after a tenth, a half and all n erase-insert
// pairs, which is where the dead leaves tax the queries. Same victims and fresh points as the update rows above. Added
// only for --variant tombstone32; nothing above changes.
template <int D>
void tombstone_rows(const RunConfig& cfg, const std::vector<Point<D>>& pts, const std::vector<Point<D>>& fresh,
                    std::size_t pool, PerfCounters& pc, json& rows) {
  const std::size_t n = pts.size();
  NullTracer tracer;
  std::vector<std::size_t> order(n);
  for (std::size_t i = 0; i < n; ++i) order[i] = i;
  {
    std::mt19937_64 rng(cfg.seed + 2000);
    std::shuffle(order.begin(), order.end(), rng);
  }
  double clock_ns = 0;
  {
    const int reps = 1000000;
    std::uint64_t acc = 0;
    auto c0 = Clock::now();
    for (int i = 0; i < reps; ++i) acc += static_cast<std::uint64_t>(Clock::now().time_since_epoch().count() & 1);
    clock_ns = since_ms(c0) * 1e6 / reps;
    if (acc == 42) std::fprintf(stderr, " ");
  }
  const std::size_t marks[3] = {std::max<std::size_t>(n / 10, 1), n / 2, n};

  // One walk through the updates: queries are measured at the marks, the time of the updates alone is summed up.
  // Returns {ns per update, tree after all pairs is kept in `tree`}.
  auto walk = [&](auto& tree, const char* structure, const std::string& detail, json extra) {
    std::vector<Point<D>> live = pts;
    double upd_ns = 0;
    std::size_t done = 0;
    for (std::size_t mark : marks) {
      auto t0 = Clock::now();
      for (; done < mark; ++done) {
        tree.erase(live[order[done]]);
        tree.insert(fresh[done]);
        live[order[done]] = fresh[done];
      }
      upd_ns += since_ms(t0) * 1e6;
      char pairs[64];
      std::snprintf(pairs, sizeof(pairs), "%zu%% of n pairs", 100 * mark / n);
      const std::string where = mark == n ? "" : std::string(", after ") + pairs;
      const std::string d = detail + "; " + std::to_string(tree.node_count()) + " nodes";
      auto qs = generate_queries<D>(cfg.query_mode, live, 20000, cfg.seed + 15);
      rows.push_back(row("after updates", "nearest neighbour" + where, structure, d + ", eps 0",
                         measure(pc, qs.size(), [&](std::size_t i) { return tree.approx_nn(qs[i], 0.0) ? 1u : 0u; }),
                         qs.size()));
      for (double side : {0.01, 0.1}) {
        auto centres = generate_queries<D>(cfg.query_mode, live, 300, cfg.seed + 16);
        std::vector<Box<D>> boxes;
        for (const auto& c : centres) boxes.push_back(make_box<D>(c, side, side));
        std::vector<Point<D>> out;
        char name[64];
        std::snprintf(name, sizeof(name), "box side %.3g", side);
        rows.push_back(row("after updates", name + where, structure, d + ", eps 0, listing",
                           measure(pc, boxes.size(),
                                   [&](std::size_t i) {
                                     out.clear();
                                     return tree.approx_range(boxes[i], 0.0, &out);
                                   }),
                           boxes.size()));
      }
    }
    json r = {{"group", "update"},
              {"what", "erase + insert pairs (n pairs)"},
              {"structure", structure},
              {"detail", detail},
              {"ns_per_op", upd_ns / double(2 * n)},
              {"queries", 2 * n},
              {"nodes", tree.node_count()}};
    for (auto& [k, v] : extra.items()) r[k] = v;
    rows.push_back(r);
  };

  {
    auto a = make_allocator("arena", sizeof(typename Sqt<D>::Node), 4 * pool, cfg.seed);
    Sqt<D> t(*a, tracer, cfg.seed);
    t.set_overlay(cfg.overlay && cfg.shortcut);
    t.bulk_build(pts);
    walk(t, "sqt", "tower32, same updates", json::object());
  }
  for (double th : cfg.tomb_dead) {
    const std::string detail = "dead threshold " + tomb_label(th);
    auto a = make_allocator("arena", sizeof(typename Tomb<D>::Node), 4 * pool, cfg.seed);
    Tomb<D> t(*a, tracer, cfg.seed);
    t.set_overlay(cfg.overlay && cfg.shortcut);
    t.set_rebuild_threshold(th);
    t.bulk_build(pts);
    walk(t, "sqt tombstone", detail, json::object());
    rows.back()["dead_threshold"] = th;
    rows.back()["rebuilds"] = t.auto_rebuilds();
    rows.back()["dead_leaves"] = t.dead_count();
    rows.back()["live"] = t.size();

    // erase and insert timed call by call, as the "update split" rows above (clock cost taken off)
    std::vector<double> te, ti;
    std::size_t rebuilds = 0;
    for (int rep = 0; rep < 3; ++rep) {
      auto a2 = make_allocator("arena", sizeof(typename Tomb<D>::Node), 4 * pool, cfg.seed);
      Tomb<D> t2(*a2, tracer, cfg.seed);
      t2.set_overlay(cfg.overlay && cfg.shortcut);
      t2.set_rebuild_threshold(th);
      t2.bulk_build(pts);
      double e = 0, i = 0;
      for (std::size_t k = 0; k < n; ++k) {
        const auto t0 = Clock::now();
        t2.erase(pts[order[k]]);
        const auto t1 = Clock::now();
        t2.insert(fresh[k]);
        const auto t3 = Clock::now();
        e += std::chrono::duration<double, std::nano>(t1 - t0).count();
        i += std::chrono::duration<double, std::nano>(t3 - t1).count();
      }
      te.push_back(e / double(n) - clock_ns);
      ti.push_back(i / double(n) - clock_ns);
      rebuilds = t2.auto_rebuilds();
    }
    for (int which = 0; which < 2; ++which) {
      json r = {{"group", "update split"},
                {"what", which == 0 ? "erase" : "insert"},
                {"structure", "sqt tombstone"},
                {"detail", detail + (which == 0 ? ", rebuilds included" : "")},
                {"ns_per_op", median(which == 0 ? te : ti)},
                {"queries", n},
                {"dead_threshold", th},
                {"rebuilds", rebuilds}};
      rows.push_back(r);
    }
  }
}

template <int D>
json run_kd_dim(const RunConfig& cfg, int pin_cpu) {
  if (pin_cpu >= 0) {
    cpu_set_t set;
    CPU_ZERO(&set);
    CPU_SET(pin_cpu, &set);
    sched_setaffinity(0, sizeof(set), &set);
  }
  const std::size_t n = cfg.n;
  RunConfig pool_cfg = cfg;
  pool_cfg.n = 3 * n;  // n stored, n fresh for the update scenario, and room for the repeats
  // Some distributions repeat points (nested: about 13%). The skip quadtree stores a set and nanoflann a multiset, so
  // keep the first occurrence of each point: the first n distinct points are stored, the next n are for updates.
  std::vector<Point<D>> all;
  {
    std::set<Point<D>> seen;
    for (const auto& p : make_points<D>(pool_cfg))
      if (seen.insert(p).second) all.push_back(p);
    if (all.size() < 2 * n)
      throw std::invalid_argument(cfg.dist == "csv"
                                      ? "the data set has too few distinct points for this size: a run needs " +
                                            std::to_string(2 * n) + " (n stored and n held out), the file gives " +
                                            std::to_string(all.size())
                                      : "too many repeated points for this distribution and size");
  }
  const std::vector<Point<D>> pts(all.begin(), all.begin() + static_cast<std::ptrdiff_t>(n));
  const std::vector<Point<D>> fresh(all.begin() + static_cast<std::ptrdiff_t>(n),
                                    all.begin() + static_cast<std::ptrdiff_t>(2 * n));
  KdData<D> data;
  for (const auto& p : pts) data.pts.push_back(kd_point<D>(p));

  PerfCounters pc;
  json rows = json::array();
  auto alloc = make_allocator("arena", sizeof(typename Sqt<D>::Node), 4 * all.size(), cfg.seed);
  NullTracer tracer;
  // Every skip quadtree below gets the switch before its bulk_build, so the switch applies to all of them (and to rebuild()).
  auto set_switch = [&](Sqt<D>& t) { t.set_overlay(cfg.overlay && cfg.shortcut); };

  // ---- build and memory
  {
    std::vector<double> sq, kd;
    for (int rep = 0; rep < 3; ++rep) {
      auto t0 = Clock::now();
      Sqt<D> t(*alloc, tracer, cfg.seed);
    set_switch(t);
      t.bulk_build(pts);
      sq.push_back(since_ms(t0));
      t0 = Clock::now();
      KdStatic<D> k(D, data, nanoflann::KDTreeSingleIndexAdaptorParams(cfg.kd_leaf));
      kd.push_back(since_ms(t0));
    }
    Sqt<D> t(*alloc, tracer, cfg.seed);
    set_switch(t);
    t.bulk_build(pts);
    std::size_t internal = 0, leaves = 0;
    t.for_each_node([&](const auto& v) { (v.leaf ? leaves : internal)++; });
    KdStatic<D> k(D, data, nanoflann::KDTreeSingleIndexAdaptorParams(cfg.kd_leaf));
    json b = {{"group", "build"}, {"what", "build from the point set"}, {"detail", "ms"}, {"queries", 0}};
    json s = b, d = b;
    s["structure"] = "sqt";
    s["ns_per_op"] = median(sq) * 1e6;
    s["bytes_per_point"] = double(internal * sizeof(typename Sqt<D>::Node) + leaves * sizeof(typename Sqt<D>::Leaf)) / double(n);
    d["structure"] = "kd";
    d["ns_per_op"] = median(kd) * 1e6;
    d["bytes_per_point"] = double(k.usedMemory(k) + n * sizeof(std::uint32_t)) / double(n);
    s["build_ms"] = median(sq);
    d["build_ms"] = median(kd);
    rows.push_back(s);
    rows.push_back(d);
    if (cfg.pcl) {
      std::vector<double> pt;
      for (int rep = 0; rep < 3; ++rep) {
        auto t0 = Clock::now();
        PclOctreeT<D> o(pts, cfg.pcl_depth, cfg.kd_leaf);
        pt.push_back(since_ms(t0));
      }
      PclOctreeT<D> o(pts, cfg.pcl_depth, cfg.kd_leaf);
      json p = b;
      p["structure"] = "pcl";
      p["ns_per_op"] = median(pt) * 1e6;
      p["bytes_per_point"] = o.bytes_per_point();
      p["build_ms"] = median(pt);
      p["detail"] = "ms; octree and point cloud, depth " + std::to_string(o.depth());
      rows.push_back(p);
    }
  }

  Sqt<D> tree(*alloc, tracer, cfg.seed);
    set_switch(tree);
  tree.bulk_build(pts);
  KdStatic<D> kd(D, data, nanoflann::KDTreeSingleIndexAdaptorParams(cfg.kd_leaf));
  std::unique_ptr<PclOctreeT<D>> pcl;
  if (cfg.pcl) pcl = std::make_unique<PclOctreeT<D>>(pts, cfg.pcl_depth, cfg.kd_leaf);

  // ---- exact lookup (queries at stored points) and nearest neighbour
  {
    auto qs = generate_queries<D>("data", pts, 20000, cfg.seed + 11);
    rows.push_back(row("locate", "find a stored point", "sqt", "",
                       measure(pc, qs.size(), [&](std::size_t i) { return tree.contains(qs[i]) ? 1u : 0u; }),
                       qs.size()));
    rows.push_back(row("locate", "find a stored point", "kd", "nearest at distance 0",
                       measure(pc, qs.size(),
                               [&](std::size_t i) {
                                 double d2 = 1;
                                 kd_nn<D>(kd, qs[i], 0.0f, &d2);
                                 return d2 == 0 ? 1u : 0u;
                               }),
                       qs.size()));
    if (pcl) {
      rows.push_back(row("locate", "find a stored point", "pcl", "nearest at distance 0",
                         measure(pc, qs.size(), [&](std::size_t i) { return pcl->nearest(qs[i]) == 0 ? 1u : 0u; }),
                         qs.size()));
      rows.push_back(row("locate", "find a stored point", "pcl", "voxel occupied (isVoxelOccupiedAtPoint)",
                         measure(pc, qs.size(), [&](std::size_t i) { return pcl->occupied(qs[i]) ? 1u : 0u; }),
                         qs.size()));
    }
  }
  {
    auto qs = generate_queries<D>(cfg.query_mode, pts, 20000, cfg.seed + 12);
    for (double eps : {0.0, 0.1}) {
      std::string e = "eps " + std::to_string(eps).substr(0, 3);
      rows.push_back(row("nn", "nearest neighbour", "sqt", e,
                         measure(pc, qs.size(), [&](std::size_t i) { return tree.approx_nn(qs[i], eps) ? 1u : 0u; }),
                         qs.size()));
      rows.push_back(row("nn", "nearest neighbour", "kd", e,
                         measure(pc, qs.size(), [&](std::size_t i) { return kd_nn<D>(kd, qs[i], float(eps)); }),
                         qs.size()));
    }
    if (pcl) {
      rows.push_back(row("nn", "nearest neighbour", "pcl", "exact (nearestKSearch)",
                         measure(pc, qs.size(), [&](std::size_t i) { return pcl->nearest(qs[i]) >= 0 ? 1u : 0u; }),
                         qs.size()));
      rows.push_back(row("nn", "nearest neighbour", "pcl", "approximate (approxNearestSearch, leaf only)",
                         measure(pc, qs.size(), [&](std::size_t i) { return pcl->approx_nearest(qs[i]) ? 1u : 0u; }),
                         qs.size()));
    }
  }

  // ---- boxes: side s (fraction of the domain), aspect ratio a = width / height
  for (double s : {0.001, 0.01, 0.1})
    for (double a : {1.0, 10.0, 100.0}) {
      const double w = std::min(1.0, s * std::sqrt(a)), h = s / std::sqrt(a);
      char name[64];
      std::snprintf(name, sizeof(name), "box side %.3g, aspect %g", s, a);
      auto centres = generate_queries<D>(cfg.query_mode, pts, 2000, cfg.seed + 13);
      std::vector<std::uint32_t> kout;
      std::vector<Point<D>> sout;
      double probe = 0;
      for (int i = 0; i < 20; ++i) probe += double(kd_box<D>(kd, make_box<D>(centres[i], w, h), kout)) / 20;
      const std::size_t q = std::min(query_count(probe), centres.size());
      std::vector<Box<D>> boxes;
      for (std::size_t i = 0; i < q; ++i) boxes.push_back(make_box<D>(centres[i], w, h));
      int mismatch = 0;
      for (std::size_t i = 0; i < std::min<std::size_t>(q, 50); ++i) {
        sout.clear();
        mismatch += tree.approx_range(boxes[i], 0.0, &sout) != kd_box<D>(kd, boxes[i], kout);
      }
      for (double eps : {0.0, 0.1}) {
        std::string e = "eps " + std::to_string(eps).substr(0, 3);
        json r = row("box", name, "sqt", e,
                     measure(pc, q,
                             [&](std::size_t i) {
                               sout.clear();
                               return tree.approx_range(boxes[i], eps, &sout);
                             }),
                     q);
        if (eps == 0) r["mismatch"] = mismatch;
        rows.push_back(r);
      }
      rows.push_back(row("box", name, "kd", "exact",
                         measure(pc, q, [&](std::size_t i) { return kd_box<D>(kd, boxes[i], kout); }), q));
      if (pcl) {
        int pm = 0;
        for (std::size_t i = 0; i < std::min<std::size_t>(q, 50); ++i)
          pm += pcl->box(boxes[i]) != kd_box<D>(kd, boxes[i], kout);
        json r = row("box", name, "pcl", "exact (boxSearch)",
                     measure(pc, q, [&](std::size_t i) { return pcl->box(boxes[i]); }), q);
        r["mismatch"] = pm;
        rows.push_back(r);
      }
    }

  // ---- balls of radius s / 2
  for (double s : {0.001, 0.01, 0.1}) {
    const double r = 0.5 * s * double(kCoordMax);
    char name[64];
    std::snprintf(name, sizeof(name), "ball diameter %.3g", s);
    auto centres = generate_queries<D>(cfg.query_mode, pts, 2000, cfg.seed + 14);
    std::vector<nanoflann::ResultItem<std::uint32_t, double>> kout;
    std::vector<Point<D>> sout;
    double probe = 0;
    for (int i = 0; i < 20; ++i) probe += double(kd_ball<D>(kd, centres[i], r, kout)) / 20;
    const std::size_t q = std::min(query_count(probe), centres.size());
    int mismatch = 0;
    for (std::size_t i = 0; i < std::min<std::size_t>(q, 50); ++i) {
      sout.clear();
      mismatch += tree.approx_range_ball(centres[i], r, 0.0, &sout) != kd_ball<D>(kd, centres[i], r, kout);
    }
    for (double eps : {0.0, 0.1}) {
      std::string e = "eps " + std::to_string(eps).substr(0, 3);
      json rr = row("ball", name, "sqt", e + ", ball query",
                    measure(pc, q,
                            [&](std::size_t i) {
                              sout.clear();
                              return tree.approx_range_ball(centres[i], r, eps, &sout);
                            }),
                    q);
      if (eps == 0) rr["mismatch"] = mismatch;
      rows.push_back(rr);
    }
    rows.push_back(row("ball", name, "sqt", "eps 0.1, critical squares",
                       measure(pc, q,
                               [&](std::size_t i) {
                                 sout.clear();
                                 return tree.approx_range_ball_critical(centres[i], r, 0.1, &sout);
                               }),
                       q));
    rows.push_back(row("ball", name, "kd", "exact",
                       measure(pc, q, [&](std::size_t i) { return kd_ball<D>(kd, centres[i], r, kout); }), q));
    if (pcl) {
      int pm = 0;
      for (std::size_t i = 0; i < std::min<std::size_t>(q, 50); ++i)
        pm += pcl->ball(centres[i], r) != kd_ball<D>(kd, centres[i], r, kout);
      json rr = row("ball", name, "pcl", "exact (radiusSearch)",
                    measure(pc, q, [&](std::size_t i) { return pcl->ball(centres[i], r); }), q);
      rr["mismatch"] = pm;
      rows.push_back(rr);
    }
  }

  // ---- updates: n erase-insert pairs, then queries on the changed structures
  {
    std::vector<Point<D>> live = pts;
    data.pts.reserve(2 * n);
    KdDynamic<D> dyn(D, data);  // the constructor adds the n points of `data`
    std::vector<std::uint32_t> kdid(n);
    for (std::size_t i = 0; i < n; ++i) kdid[i] = static_cast<std::uint32_t>(i);
    Sqt<D> t(*alloc, tracer, cfg.seed);
    set_switch(t);
    t.bulk_build(pts);
    std::mt19937_64 rng(cfg.seed + 2000);
    std::vector<std::size_t> victim(n);
    for (std::size_t k = 0; k < n; ++k) victim[k] = static_cast<std::size_t>(rng() % n);
    // distinct victims: erase each live slot at most once, in random order
    std::vector<std::size_t> order(n);
    for (std::size_t i = 0; i < n; ++i) order[i] = i;
    std::shuffle(order.begin(), order.end(), rng);
    const std::size_t pairs = n;
    auto t0 = Clock::now();
    for (std::size_t k = 0; k < pairs; ++k) {
      t.erase(live[order[k]]);
      t.insert(fresh[k]);
    }
    const double sq_ns = since_ms(t0) * 1e6 / double(2 * pairs);
    t0 = Clock::now();
    for (std::size_t k = 0; k < pairs; ++k) {
      dyn.removePoint(kdid[order[k]]);
      data.pts.push_back(kd_point<D>(fresh[k]));
      const auto id = static_cast<std::uint32_t>(data.pts.size() - 1);
      dyn.addPoints(id, id);
      kdid[order[k]] = id;
    }
    const double kd_ns = since_ms(t0) * 1e6 / double(2 * pairs);
    json a = {{"group", "update"},
              {"what", "erase + insert pairs (n pairs)"},
              {"queries", 2 * pairs},
              {"detail", "ns per update"}};
    json b = a;
    a["structure"] = "sqt";
    a["ns_per_op"] = sq_ns;
    b["structure"] = "kd";
    b["detail"] = "logarithmic forest";
    b["ns_per_op"] = kd_ns;
    rows.push_back(a);
    rows.push_back(b);
    std::unique_ptr<PclOctreeT<D>> pcl_u;
    if (cfg.pcl) {
      pcl_u = std::make_unique<PclOctreeT<D>>(pts, cfg.pcl_depth, cfg.kd_leaf);
      t0 = Clock::now();
      for (std::size_t k = 0; k < pairs; ++k) {
        pcl_u->erase(live[order[k]]);
        pcl_u->insert(fresh[k]);
      }
      json c = a;
      c["structure"] = "pcl";
      c["detail"] = "erase takes one index out of its leaf";
      c["ns_per_op"] = since_ms(t0) * 1e6 / double(2 * pairs);
      c["points_after"] = pcl_u->points();
      rows.push_back(c);
    }
    for (std::size_t k = 0; k < pairs; ++k) live[order[k]] = fresh[k];

    auto qs = generate_queries<D>(cfg.query_mode, live, 20000, cfg.seed + 15);
    auto after = [&](const char* label, Sqt<D>& tr) {
      rows.push_back(row("after updates", "nearest neighbour", label, "eps 0",
                         measure(pc, qs.size(), [&](std::size_t i) { return tr.approx_nn(qs[i], 0.0) ? 1u : 0u; }),
                         qs.size()));
    };
    after("sqt", t);
    rows.push_back(row("after updates", "nearest neighbour", "kd", "logarithmic forest, eps 0",
                       measure(pc, qs.size(), [&](std::size_t i) { return kd_nn<D>(dyn, qs[i], 0.0f); }), qs.size()));
    if (pcl_u)
      rows.push_back(row("after updates", "nearest neighbour", "pcl", "exact, after updates",
                         measure(pc, qs.size(), [&](std::size_t i) { return pcl_u->nearest(qs[i]) >= 0 ? 1u : 0u; }),
                         qs.size()));
    {
      auto t1 = Clock::now();
      t.rebuild();
      json c = {{"group", "update"},
                {"what", "rebuild sqt from its points"},
                {"structure", "sqt"},
                {"detail", "ms"},
                {"queries", 0}};
      c["ns_per_op"] = since_ms(t1) * 1e6;
      rows.push_back(c);
    }
    after("sqt rebuilt", t);
  }

  // ---- updates, split: the time of the erases and of the inserts apart, and of locating the same victims. Each pair is
  // erase(victim), insert(fresh) as above, but every call is timed on its own (the cost of reading the clock, measured
  // here, is taken off). The locate pass runs over the same victims in a tree that has not been updated; for the kd-tree
  // the matching query is a nearest-neighbour search at distance 0, since removing by index needs no search.
  {
    const std::size_t pairs = n;
    std::vector<double> sq_e, sq_i, kd_e, kd_i, pcl_e, pcl_i;
    double clock_ns = 0;
    {
      const int reps = 1000000;
      std::uint64_t acc = 0;
      auto c0 = Clock::now();
      for (int i = 0; i < reps; ++i) acc += static_cast<std::uint64_t>(Clock::now().time_since_epoch().count() & 1);
      clock_ns = since_ms(c0) * 1e6 / reps;
      if (acc == 42) std::fprintf(stderr, " ");
    }
    auto ns_between = [](Clock::time_point a, Clock::time_point b) {
      return std::chrono::duration<double, std::nano>(b - a).count();
    };
    std::vector<std::size_t> order(n);
    for (std::size_t i = 0; i < n; ++i) order[i] = i;
    std::mt19937_64 rng(cfg.seed + 2000);
    std::shuffle(order.begin(), order.end(), rng);
    for (int rep = 0; rep < 3; ++rep) {
      {
        auto a2 = make_allocator("arena", sizeof(typename Sqt<D>::Node), 4 * all.size(), cfg.seed);
        Sqt<D> t(*a2, tracer, cfg.seed);
        set_switch(t);
        t.bulk_build(pts);
        double te = 0, ti = 0;
        for (std::size_t k = 0; k < pairs; ++k) {
          const auto t0 = Clock::now();
          t.erase(pts[order[k]]);
          const auto t1 = Clock::now();
          t.insert(fresh[k]);
          const auto t2 = Clock::now();
          te += ns_between(t0, t1);
          ti += ns_between(t1, t2);
        }
        sq_e.push_back(te / double(pairs) - clock_ns);
        sq_i.push_back(ti / double(pairs) - clock_ns);
      }
      {
        KdData<D> d2;
        d2.pts.reserve(2 * n);
        for (const auto& p : pts) d2.pts.push_back(kd_point<D>(p));
        KdDynamic<D> dyn(D, d2);
        std::vector<std::uint32_t> id(n);
        for (std::size_t i = 0; i < n; ++i) id[i] = static_cast<std::uint32_t>(i);
        double te = 0, ti = 0;
        for (std::size_t k = 0; k < pairs; ++k) {
          const auto t0 = Clock::now();
          dyn.removePoint(id[order[k]]);
          const auto t1 = Clock::now();
          d2.pts.push_back(kd_point<D>(fresh[k]));
          const auto nid = static_cast<std::uint32_t>(d2.pts.size() - 1);
          dyn.addPoints(nid, nid);
          const auto t2 = Clock::now();
          id[order[k]] = nid;
          te += ns_between(t0, t1);
          ti += ns_between(t1, t2);
        }
        kd_e.push_back(te / double(pairs) - clock_ns);
        kd_i.push_back(ti / double(pairs) - clock_ns);
      }
      if (cfg.pcl) {
        PclOctreeT<D> o(pts, cfg.pcl_depth, cfg.kd_leaf);
        double te = 0, ti = 0;
        for (std::size_t k = 0; k < pairs; ++k) {
          const auto t0 = Clock::now();
          o.erase(pts[order[k]]);
          const auto t1 = Clock::now();
          o.insert(fresh[k]);
          const auto t2 = Clock::now();
          te += ns_between(t0, t1);
          ti += ns_between(t1, t2);
        }
        pcl_e.push_back(te / double(pairs) - clock_ns);
        pcl_i.push_back(ti / double(pairs) - clock_ns);
      }
    }
    auto split_row = [&](const char* what, const char* structure, const char* detail, double ns) {
      return json{{"group", "update split"}, {"what", what},       {"structure", structure},
                  {"detail", detail},        {"ns_per_op", ns},    {"queries", pairs}};
    };
    rows.push_back(split_row("erase", "sqt", "ns per erase, in a mixed erase/insert run", median(sq_e)));
    rows.push_back(split_row("erase", "kd", "logarithmic forest, removePoint", median(kd_e)));
    rows.push_back(split_row("insert", "sqt", "ns per insert, in a mixed erase/insert run", median(sq_i)));
    rows.push_back(split_row("insert", "kd", "logarithmic forest, addPoints", median(kd_i)));
    if (cfg.pcl) {
      rows.push_back(split_row("erase", "pcl", "one index out of the leaf, empty voxel dropped", median(pcl_e)));
      rows.push_back(split_row("insert", "pcl", "addPointToCloud", median(pcl_i)));
    }
    // locate only, over the victims, in the tree before any update
    std::vector<Point<D>> victims;
    for (std::size_t k = 0; k < pairs; ++k) victims.push_back(pts[order[k]]);
    rows.push_back(row("update split", "locate victims", "sqt", "contains, tree not updated",
                       measure(pc, victims.size(), [&](std::size_t i) { return tree.contains(victims[i]) ? 1u : 0u; }),
                       victims.size()));
    if (pcl)
      rows.push_back(row("update split", "locate victims", "pcl", "nearest at distance 0, octree not updated",
                         measure(pc, victims.size(), [&](std::size_t i) { return pcl->nearest(victims[i]) == 0 ? 1u : 0u; }),
                         victims.size()));
    {
      KdData<D> d3;
      for (const auto& p : pts) d3.pts.push_back(kd_point<D>(p));
      KdDynamic<D> dyn(D, d3);
      rows.push_back(row("update split", "locate victims", "kd", "nearest at distance 0, forest not updated",
                         measure(pc, victims.size(), [&](std::size_t i) { return kd_nn<D>(dyn, victims[i], 0.0f); }),
                         victims.size()));
    }
  }

  if (cfg.variant == "tombstone32") tombstone_rows<D>(cfg, pts, fresh, all.size(), pc, rows);

  json out = {{"rows", rows},
              {"n", n},
              {"kd_leaf", cfg.kd_leaf},
              {"pcl", cfg.pcl},
              {"pcl_depth", cfg.pcl ? pcl->depth() : 0},
              {"dim", D},
              {"pinned_cpu", pin_cpu},
              {"overlay", cfg.overlay},
              {"shortcut", cfg.shortcut}};
  if (cfg.variant == "tombstone32") out["tomb_dead"] = cfg.tomb_dead;
  return out;
}

}  // namespace

json run_kd(const RunConfig& cfg, int pin_cpu) {
  if (cfg.dist == "csv") {
    // A file's dimension is its number of columns. Reading a 3D file as 2D would drop z, which changes the density
    // of the points and makes the comparison with PCL unfair, so it is refused.
    const int cols = csv_columns(cfg.csv);
    if (cols != cfg.dim)
      throw std::invalid_argument("the data set is " + std::to_string(cols) + "D; run it as " + std::to_string(cols) +
                                  "D (a 3D file is never projected onto 2D)");
  }
  return cfg.dim == 3 ? run_kd_dim<3>(cfg, pin_cpu) : run_kd_dim<2>(cfg, pin_cpu);
}

}  // namespace sqt
