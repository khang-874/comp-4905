// Where the time of a point query goes: wall time, cycles, instructions, mispredicted branches, L1d, dTLB and
// last-level misses per query, for locate and nearest neighbour on the tower32 tree and on nanoflann (single index,
// leaf size
// --kd-leaf), queries at stored points. Untraced, Release build. The counters are multiplexed by the kernel, so read
// them as approximate. See docs/findings.md, "Why fewer misses did not make the quadtree faster".

#include <sched.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <map>
#include <nanoflann.hpp>
#include <set>
#include <stdexcept>

#include "experiment.hpp"
#include "perf_counters.hpp"
#include "sqt/compact32_quadtree.hpp"

namespace sqt {
namespace {

constexpr int D = 2;
using Clock = std::chrono::steady_clock;
using Sqt = Tower32SkipQuadtree<D, NullTracer>;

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
using Kd = nanoflann::KDTreeSingleIndexAdaptor<Metric, KdData, 2>;

// Nearest neighbour as bench/kd_compare.cpp asks it; the squared distance goes to *d2.
double kd_nn_d2(const Kd& kd, const Point<D>& c) {
  const double q[2] = {double(c[0]), double(c[1])};
  std::uint32_t idx = 0;
  double d2 = 0;
  nanoflann::KNNResultSet<double, std::uint32_t> rs(1);
  rs.init(&idx, &d2);
  kd.findNeighbors(rs, q, nanoflann::SearchParameters(0.0f));
  return d2;
}

double median(std::vector<double> v) {
  std::sort(v.begin(), v.end());
  return v.empty() ? 0 : v[v.size() / 2];
}

// f(i) returns 0 or 1 (1 when the query found its answer). Medians over 5 passes, per query.
template <class F>
nlohmann::json measure_one(PerfCounters& pc, const char* what, const char* structure, std::size_t q, F&& f) {
  std::uint64_t sink = 0;
  for (std::size_t i = 0; i < std::max<std::size_t>(q / 10, 1); ++i) sink += f(i % q);
  std::vector<double> ns;
  std::map<std::string, std::vector<double>> counters;
  std::uint64_t found = 0;
  for (int pass = 0; pass < 5; ++pass) {
    std::uint64_t total = 0;
    auto t0 = Clock::now();
    pc.start();
    for (std::size_t i = 0; i < q; ++i) total += f(i);
    pc.stop();
    ns.push_back(std::chrono::duration<double, std::nano>(Clock::now() - t0).count() / double(q));
    for (const auto& v : pc.read())
      if (v.available) counters[v.name].push_back(v.value / double(q));
    sink += total;
    found = total;
  }
  if (sink == 42) std::fprintf(stderr, " ");
  nlohmann::json r = {
      {"what", what}, {"structure", structure}, {"queries", q}, {"found", found}, {"ns_per_op", median(ns)}};
  // A counter that could not be read is null, never 0.
  for (const char* name :
       {"cycles", "instructions", "branch-misses", "L1d-load-misses", "dTLB-load-misses", "LLC-load-misses"}) {
    auto it = counters.find(name);
    r[name] = it == counters.end() ? nlohmann::json(nullptr) : nlohmann::json(median(it->second));
  }
  if (!r["cycles"].is_null() && !r["instructions"].is_null() && r["cycles"].get<double>() > 0)
    r["ipc"] = r["instructions"].get<double>() / r["cycles"].get<double>();
  else
    r["ipc"] = nullptr;
  return r;
}

}  // namespace

nlohmann::json run_profile(const RunConfig& cfg, int pin_cpu) {
  if (cfg.dist == "csv") throw std::invalid_argument("query profile needs a generated distribution, not csv");
  if (pin_cpu >= 0) {
    cpu_set_t set;
    CPU_ZERO(&set);
    CPU_SET(pin_cpu, &set);
    sched_setaffinity(0, sizeof(set), &set);
  }
  RunConfig pool_cfg = cfg;
  pool_cfg.n = 3 * cfg.n;
  std::vector<Point<D>> pts;
  {
    std::set<Point<D>> seen;
    for (const auto& p : make_points<D>(pool_cfg))
      if (pts.size() < cfg.n && seen.insert(p).second) pts.push_back(p);
  }
  KdData data;
  data.pts.reserve(pts.size());
  for (const auto& p : pts) data.pts.push_back({double(p[0]), double(p[1])});
  auto alloc = make_allocator("arena", sizeof(Sqt::Node), 4 * pts.size(), cfg.seed);
  NullTracer tracer;
  Sqt tree(*alloc, tracer, cfg.seed);
  tree.set_overlay(cfg.overlay && cfg.shortcut);
  tree.bulk_build(pts);
  Kd kd(2, data, nanoflann::KDTreeSingleIndexAdaptorParams(cfg.kd_leaf));
  const auto depth0 = tree.depth0();

  const auto qs = generate_queries<D>("data", pts, 20000, cfg.seed + 11);
  PerfCounters pc(true);
  nlohmann::json rows = nlohmann::json::array();
  rows.push_back(
      measure_one(pc, "locate", "sqt", qs.size(), [&](std::size_t i) { return tree.contains(qs[i]) ? 1u : 0u; }));
  rows.push_back(
      measure_one(pc, "locate", "kd", qs.size(), [&](std::size_t i) { return kd_nn_d2(kd, qs[i]) == 0 ? 1u : 0u; }));
  rows.push_back(
      measure_one(pc, "nn", "sqt", qs.size(), [&](std::size_t i) { return tree.approx_nn(qs[i], 0.0) ? 1u : 0u; }));
  rows.push_back(measure_one(pc, "nn", "kd", qs.size(), [&](std::size_t i) {
    kd_nn_d2(kd, qs[i]);
    return 1u;
  }));
  return {{"n", pts.size()},
          {"pinned_cpu", pin_cpu},
          {"kd_leaf", cfg.kd_leaf},
          {"skip_levels", tree.levels()},
          {"level0_max_depth", depth0.first},
          {"level0_mean_depth", depth0.second},
          {"rows", rows}};
}

}  // namespace sqt
