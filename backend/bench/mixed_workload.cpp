// Updates mixed with dense range queries on the tower32 tree, and when a rebuild pays. `bulk_build` and `rebuild()`
// keep the points sorted in Morton order, which answers a cell lying wholly inside a query without visiting it; the
// first insert or erase drops that array, so queries fall back to the walk until the next rebuild. Each round is
// `u` erase-insert pairs followed by one box query that lists its points, and the tree is rebuilt every R pairs (or
// never). Untraced, Release build. See docs/findings.md, "Updates and the sorted points".

#include <sched.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <random>
#include <set>
#include <stdexcept>

#include "experiment.hpp"
#include "sqt/compact32_quadtree.hpp"

namespace sqt {
namespace {

constexpr int D = 2;
using Clock = std::chrono::steady_clock;
using Sqt = Tower32SkipQuadtree<D, NullTracer>;
using Tomb = Tombstone32SkipQuadtree<D, NullTracer>;

// Inserts the longest configuration needs: 50 rounds of 1000 pairs, or 2000 rounds of 10.
constexpr std::size_t kFresh = 50000;
// The most erase-insert pairs of a tombstone row.
constexpr std::size_t kTombPairs = 200000;

Box<D> centred_box(const Point<D>& c, double side) {
  const double half = 0.5 * side * double(kCoordMax);
  Box<D> b;
  for (int d = 0; d < D; ++d) {
    b.lo[d] = std::max<std::int64_t>(0, static_cast<std::int64_t>(double(c[d]) - half));
    b.hi[d] = std::min<std::int64_t>(kCoordMax, static_cast<std::int64_t>(double(c[d]) + half));
  }
  return b;
}

double ns_since(Clock::time_point t0) { return std::chrono::duration<double, std::nano>(Clock::now() - t0).count(); }

}  // namespace

nlohmann::json run_mixed(const RunConfig& cfg, int pin_cpu) {
  if (cfg.dist == "csv") throw std::invalid_argument("mixed workload needs a generated distribution, not csv");
  if (pin_cpu >= 0) {
    cpu_set_t set;
    CPU_ZERO(&set);
    CPU_SET(pin_cpu, &set);
    sched_setaffinity(0, sizeof(set), &set);
  }
  RunConfig pool_cfg = cfg;
  pool_cfg.n = 3 * cfg.n;
  std::vector<Point<D>> pts, fresh;  // n stored, then fresh points for the inserts
  // The tombstone rows run n pairs (so the dead leaves can reach any threshold), at most kTombPairs.
  const bool tomb = cfg.variant == "tombstone32";
  const std::size_t tomb_pairs = std::min(cfg.n, kTombPairs);
  const std::size_t fresh_wanted = tomb ? std::max(kFresh, tomb_pairs) : kFresh;
  {
    std::set<Point<D>> seen;
    for (const auto& p : make_points<D>(pool_cfg)) {
      if (!seen.insert(p).second) continue;
      if (pts.size() < cfg.n)
        pts.push_back(p);
      else if (fresh.size() < fresh_wanted)
        fresh.push_back(p);
    }
  }
  if (pts.size() < cfg.n || fresh.size() < fresh_wanted)
    throw std::invalid_argument("not enough distinct points for the mixed workload");
  NullTracer tracer;
  nlohmann::json rows = nlohmann::json::array();
  std::vector<Point<D>> out;
  std::uint64_t sink = 0;

  for (double side : {0.01, 0.1}) {
    for (std::size_t u : {1, 10, 100, 1000}) {
      // about 20,000 pairs in all, at least 50 rounds, at most 2000
      const std::size_t rounds = std::clamp<std::size_t>(20000 / u, 50, 2000);
      // 0 = never rebuild
      for (std::size_t every : {std::size_t{0}, std::size_t{100}, std::size_t{1000}, std::size_t{10000}}) {
        auto alloc = make_allocator("arena", sizeof(Sqt::Node), 4 * pts.size(), cfg.seed);
        Sqt tree(*alloc, tracer, cfg.seed);
        tree.set_overlay(cfg.overlay && cfg.shortcut);
        tree.bulk_build(pts);
        std::vector<Point<D>> live = pts;
        std::mt19937_64 rng(cfg.seed + 77);
        std::size_t next = 0, since = 0, rebuilds = 0;
        double t_upd = 0, t_qry = 0, t_reb = 0, results = 0;
        for (std::size_t r = 0; r < rounds; ++r) {
          auto t0 = Clock::now();
          for (std::size_t k = 0; k < u; ++k) {
            const std::size_t v = static_cast<std::size_t>(rng() % live.size());
            tree.erase(live[v]);
            tree.insert(fresh[next]);
            live[v] = fresh[next++];
          }
          t_upd += ns_since(t0);
          since += u;
          if (every != 0 && since >= every) {
            t0 = Clock::now();
            tree.rebuild();
            t_reb += ns_since(t0);
            ++rebuilds;
            since = 0;
          }
          const Box<D> box = centred_box(live[static_cast<std::size_t>(rng() % live.size())], side);
          out.clear();
          t0 = Clock::now();
          const auto c = tree.approx_range(box, 0.0, &out);
          t_qry += ns_since(t0);
          results += double(c);
          sink += out.size();
        }
        const double R = double(rounds);
        rows.push_back({{"what", "box side " + std::to_string(side).substr(0, 5)},
                        {"updates_per_query", u},
                        {"rebuild_every", every},
                        {"rounds", rounds},
                        {"rebuilds", rebuilds},
                        {"results_per_query", results / R},
                        {"ns_per_round", (t_upd + t_qry + t_reb) / R},
                        {"update_ns_per_round", t_upd / R},
                        {"query_ns", t_qry / R},
                        {"rebuild_ns_per_round", t_reb / R}});
      }
    }
  }

  // ---- tombstone32: no rebuild policy of ours; the tree rebuilds itself when more than the threshold of its leaves
  // are dead (or never). Rows carry structure "tombstone32", the threshold and, besides the usual fields, the query
  // time over the last tenth of the rounds (where the most leaves are dead) and the dead leaves at the end. n pairs in
  // all (at most kTombPairs), so with u updates per query there are n / u rounds.
  if (tomb) {
    for (double side : {0.01, 0.1}) {
      for (std::size_t u : {1, 10, 100, 1000}) {
        const std::size_t rounds = std::max<std::size_t>(tomb_pairs / u, 50);
        for (double th : cfg.tomb_dead) {
          auto alloc = make_allocator("arena", sizeof(Tomb::Node), 4 * pts.size(), cfg.seed);
          Tomb tree(*alloc, tracer, cfg.seed);
          tree.set_overlay(cfg.overlay && cfg.shortcut);
          tree.set_rebuild_threshold(th);
          tree.bulk_build(pts);
          std::vector<Point<D>> live = pts;
          std::mt19937_64 rng(cfg.seed + 77);
          std::size_t next = 0;
          double t_upd = 0, t_qry = 0, t_qry_last = 0, results = 0;
          const std::size_t last_from = rounds - std::max<std::size_t>(rounds / 10, 1);
          for (std::size_t r = 0; r < rounds; ++r) {
            auto t0 = Clock::now();
            for (std::size_t k = 0; k < u; ++k) {
              const std::size_t v = static_cast<std::size_t>(rng() % live.size());
              tree.erase(live[v]);
              tree.insert(fresh[next % fresh.size()]);
              live[v] = fresh[next++ % fresh.size()];
            }
            t_upd += ns_since(t0);
            const Box<D> box = centred_box(live[static_cast<std::size_t>(rng() % live.size())], side);
            out.clear();
            t0 = Clock::now();
            const auto c = tree.approx_range(box, 0.0, &out);
            const double q = ns_since(t0);
            t_qry += q;
            if (r >= last_from) t_qry_last += q;
            results += double(c);
            sink += out.size();
          }
          const double R = double(rounds);
          rows.push_back({{"what", "box side " + std::to_string(side).substr(0, 5)},
                          {"structure", "tombstone32"},
                          {"dead_threshold", th},
                          {"updates_per_query", u},
                          {"rebuild_every", 0},
                          {"rounds", rounds},
                          {"rebuilds", tree.auto_rebuilds()},
                          {"dead_leaves", tree.dead_count()},
                          {"results_per_query", results / R},
                          {"ns_per_round", (t_upd + t_qry) / R},
                          {"update_ns_per_round", t_upd / R},
                          {"query_ns", t_qry / R},
                          {"query_ns_last_tenth", t_qry_last / double(rounds - last_from)},
                          {"rebuild_ns_per_round", 0.0}});
        }
      }
    }
  }
  if (sink == 42) std::fprintf(stderr, " ");
  nlohmann::json head = {{"n", pts.size()}, {"pinned_cpu", pin_cpu}, {"overlay", cfg.overlay}, {"rows", rows}};
  if (tomb) head["tomb_dead"] = cfg.tomb_dead;
  return head;
}

}  // namespace sqt
