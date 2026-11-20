// Where the time of a range query goes: wall time, cycles, instructions and mispredicted branches per reported point,
// for boxes of several sizes on the tower32 tree, counting the points and listing them. Untraced, Release build.
// See docs/findings.md, "Why large range queries were slow".

#include <sched.h>

#include <algorithm>
#include <chrono>
#include <cmath>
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

Box<D> centred_box(const Point<D>& c, double side) {
  const double half = 0.5 * side * double(kCoordMax);
  Box<D> b;
  for (int d = 0; d < D; ++d) {
    b.lo[d] = std::max<std::int64_t>(0, static_cast<std::int64_t>(double(c[d]) - half));
    b.hi[d] = std::min<std::int64_t>(kCoordMax, static_cast<std::int64_t>(double(c[d]) + half));
  }
  return b;
}

double median(std::vector<double> v) {
  std::sort(v.begin(), v.end());
  return v.empty() ? 0 : v[v.size() / 2];
}

}  // namespace

nlohmann::json run_walk(const RunConfig& cfg, int pin_cpu) {
  if (cfg.dist == "csv") throw std::invalid_argument("walk profile needs a generated distribution, not csv");
  if (pin_cpu >= 0) {
    cpu_set_t set;
    CPU_ZERO(&set);
    CPU_SET(pin_cpu, &set);
    sched_setaffinity(0, sizeof(set), &set);
  }
  RunConfig pool_cfg = cfg;
  pool_cfg.n = 2 * cfg.n;
  std::vector<Point<D>> pts;
  {
    std::set<Point<D>> seen;
    for (const auto& p : make_points<D>(pool_cfg))
      if (pts.size() < cfg.n && seen.insert(p).second) pts.push_back(p);
  }
  auto alloc = make_allocator("arena", sizeof(Sqt::Node), 4 * pts.size(), cfg.seed);
  NullTracer tracer;
  Sqt tree(*alloc, tracer, cfg.seed);
  tree.set_overlay(cfg.overlay && cfg.shortcut);
  tree.bulk_build(pts);
  const auto centres = generate_queries<D>(cfg.query_mode, pts, 2000, cfg.seed + 13);

  PerfCounters pc(true);
  nlohmann::json rows = nlohmann::json::array();
  std::vector<Point<D>> out;
  // side 1 is as wide as the domain, so the box covers a large part of it
  for (double side : {0.001, 0.01, 0.1, 1.0}) {
    std::vector<Box<D>> boxes;
    double probe = 0;
    for (std::size_t i = 0; i < 20; ++i) probe += double(tree.approx_range(centred_box(centres[i], side), 0.0)) / 20;
    const std::size_t q =
        side >= 1.0 ? 20 : std::clamp<std::size_t>(static_cast<std::size_t>(2e7 / (probe + 30)), 40, centres.size());
    for (std::size_t i = 0; i < q; ++i) boxes.push_back(centred_box(centres[i], side));
    for (const bool list : {false, true}) {
      auto run = [&](std::size_t i) {
        if (!list) return tree.approx_range(boxes[i], 0.0);
        out.clear();
        return tree.approx_range(boxes[i], 0.0, &out);
      };
      std::uint64_t sink = 0;
      for (std::size_t i = 0; i < std::max<std::size_t>(q / 10, 1); ++i) sink += run(i % q);
      std::vector<double> ns, cycles, instr, miss;
      double results = 0;
      for (int pass = 0; pass < 5; ++pass) {
        std::uint64_t total = 0;
        auto t0 = Clock::now();
        pc.start();
        for (std::size_t i = 0; i < q; ++i) total += run(i);
        pc.stop();
        const double t = std::chrono::duration<double, std::nano>(Clock::now() - t0).count();
        sink += total;
        results = double(total) / double(q);
        ns.push_back(t / double(total));
        for (const auto& v : pc.read()) {
          if (!v.available) continue;
          if (v.name == "cycles") cycles.push_back(v.value / double(total));
          if (v.name == "instructions") instr.push_back(v.value / double(total));
          if (v.name == "branch-misses") miss.push_back(v.value / double(total));
        }
      }
      if (sink == 42) std::fprintf(stderr, " ");
      auto opt = [](const std::vector<double>& v) {
        return v.empty() ? nlohmann::json(nullptr) : nlohmann::json(median(v));
      };
      rows.push_back({{"what", "box side " + std::to_string(side).substr(0, 5)},
                      {"mode", list ? "list" : "count"},
                      {"queries", q},
                      {"results_per_op", results},
                      {"ns_per_result", median(ns)},
                      {"cycles_per_result", opt(cycles)},
                      {"instructions_per_result", opt(instr)},
                      {"branch_misses_per_result", opt(miss)}});
    }
  }
  return {{"n", pts.size()}, {"shortcut", cfg.shortcut}, {"pinned_cpu", pin_cpu}, {"rows", rows}};
}

}  // namespace sqt
