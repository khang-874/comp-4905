#pragma once
// One experiment = build a tree, run a batch of operations, measure it.
// Shared by the bench CLI and the server so both produce the same numbers
// and the same result-file format (docs/api.md, "Result files").

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <nlohmann/json.hpp>
#include <random>
#include <string>
#include <tuple>
#include <vector>

#include "cache_sim.hpp"
#include "layout.hpp"
#include "machine.hpp"
#include "sqt/skip_quadtree.hpp"
#include "sqt/workload.hpp"

namespace sqt {

struct RunConfig {
  int dim = 2;  // 2 or 3; 3 only in the simulated modes (sim, breakdown): hardware, kd, app, ... are 2D
  std::size_t n = 100000;
  std::string dist = "uniform";  // distribution name, or "csv"
  std::string csv;               // path, when dist == "csv"
  std::string dataset;           // name of that file as the server lists it (uploads); recorded in the result
  std::string dataset_sha256;    // hash of the stored file
  std::string alloc = "malloc";
  std::string variant = "baseline";    // "baseline" so far
  std::string op = "locate";           // locate | insert | erase | range | range_ball | range_critical | nn
  std::string query_mode = "uniform";  // uniform | data
  std::size_t queries = 100000;        // operations in a hardware run
  std::size_t sim_queries = 20000;     // operations in a simulated run
  double warmup_frac = 0.2;            // fraction of the simulated operations that only warm the cache
  std::uint64_t seed = 1;
  double eps = 0.1;
  double range_frac = 0.01;  // side of a range query, as a fraction of the domain
  std::size_t kd_leaf = 10;  // leaf size of the nanoflann tree in --mode kd
  bool pcl = true;           // --mode kd: also run PCL's octree (pcl_octree.cpp)
  int pcl_depth = 0;         // levels of the PCL octree; 0 = about kd_leaf points per leaf
  bool overlay = true;       // tower32: keep the sorted arrays and the update overlay (kd and mixed modes)
  bool shortcut = true;      // --mode kd and walk: false turns off the tower32 tree's whole-cell shortcut
  // tombstone32: rebuild when this fraction of the level-0 leaves is dead; negative = never. The single-run modes use
  // the first entry; --mode kd and mixed add one set of rows per entry (--tomb-dead).
  std::vector<double> tomb_dead = {0.5};
};

// "never" or "0.5" for a rebuild threshold.
inline std::string tomb_label(double frac) {
  if (frac < 0) return "never";
  char buf[32];
  std::snprintf(buf, sizeof(buf), "%g", frac);
  return buf;
}

struct CacheModel {
  std::string name;
  std::vector<CacheLevelConfig> levels;
};

// Validates names in cfg. Returns an empty string when it is usable.
std::string validate(const RunConfig& cfg);

template <int D>
std::vector<Point<D>> make_points(const RunConfig& cfg) {
  if (cfg.dist != "csv") return generate_points<D>(cfg.dist, cfg.n, cfg.seed);
  // The files are written in a fixed shuffle (scripts/prepare_*.py), so a prefix is a random subset of the file.
  auto pts = load_points_csv<D>(cfg.csv);
  if (cfg.n > 0 && cfg.n < pts.size()) pts.resize(cfg.n);
  return pts;
}

// The operands of the batch: query points, points to insert, or points to erase.
template <int D>
std::vector<Point<D>> make_operands(const RunConfig& cfg, const std::vector<Point<D>>& pts, std::size_t count) {
  if (cfg.op == "insert") return generate_points<D>(cfg.dist == "csv" ? "uniform" : cfg.dist, count, cfg.seed + 1000);
  if (cfg.op == "erase") {
    // Distinct stored points, so every erase succeeds.
    std::vector<Point<D>> victims = pts;
    std::mt19937_64 rng(cfg.seed + 2000);
    std::shuffle(victims.begin(), victims.end(), rng);
    victims.resize(std::min(count, victims.size()));
    return victims;
  }
  return generate_queries<D>(cfg.query_mode, pts, count, cfg.seed + 3000);
}

// Radius of the ball of the ball queries: the ball inscribed in the box of the range query, so that both ask about
// regions of comparable size.
inline double ball_radius(const RunConfig& cfg) { return 0.5 * cfg.range_frac * static_cast<double>(kCoordMax); }

// Runs one operation; the return value feeds a checksum so the work cannot
// be optimized away.
template <class Tree, std::size_t D>
inline std::uint64_t run_one(Tree& tree, const RunConfig& cfg, const Point<D>& p) {
  if (cfg.op == "range_ball") return tree.approx_range_ball(p, ball_radius(cfg), cfg.eps);
  if (cfg.op == "range_critical") return tree.approx_range_ball_critical(p, ball_radius(cfg), cfg.eps);
  switch (cfg.op[0]) {
    case 'l':
      return tree.contains(p);
    case 'i':
      return tree.insert(p);
    case 'e':
      return tree.erase(p);
    case 'r':
      return tree.approx_range(box_around<D>(p, cfg.range_frac), cfg.eps);
    default: {
      auto r = tree.approx_nn(p, cfg.eps);
      return r ? (*r)[0] : 0;
    }
  }
}

nlohmann::json to_json(const MachineInfo& m);
nlohmann::json to_json(const RunConfig& cfg);
nlohmann::json to_json(const CacheLevelConfig& c);

// Shape of the tree: levels, nodes, depth of level 0. A variant either has root(level) and a Node with raw_leaf()
// and raw_children(), or provides depth0() returning {max depth, mean depth} of the level-0 leaves.
template <class Tree>
nlohmann::json tree_stats(const Tree& tree) {
  using Node = typename Tree::Node;
  std::size_t max_depth = 0;
  double mean_depth = 0;
  if constexpr (requires { tree.depth0(); }) {
    std::tie(max_depth, mean_depth) = tree.depth0();
  } else {
    std::size_t leaves = 0, depth_sum = 0;
    std::vector<std::pair<const Node*, std::size_t>> stack{{tree.root(0), 0}};
    while (!stack.empty()) {
      auto [n, depth] = stack.back();
      stack.pop_back();
      if (n->raw_leaf()) {
        ++leaves;
        depth_sum += depth;
        max_depth = std::max(max_depth, depth);
      }
      for (const Node* c : n->raw_children())
        if (c) stack.push_back({c, depth + 1});
    }
    mean_depth = leaves ? static_cast<double>(depth_sum) / static_cast<double>(leaves) : 0.0;
  }
  return {{"points", tree.size()},      {"levels", tree.levels()}, {"nodes", tree.node_count()},
          {"node_bytes", sizeof(Node)}, {"max_depth0", max_depth}, {"mean_depth0", mean_depth}};
}

// Traces sim_queries operations and replays them through every model. The
// first warmup_frac of the operations warms the cache and is not counted.
nlohmann::json run_simulated(const RunConfig& cfg, const std::vector<CacheModel>& models);

// Traces sim_queries operations like run_simulated and splits the misses of the counted operations (after the
// warm-up) by skip level, node kind (leaf or internal) and bytes touched, all per operation. Misses are counted
// per access event against the first model's levels: `misses[i]` is the share that missed level i. An access that
// straddles two blocks counts once here, unlike SimResult::misses. Also reports the distinct nodes and blocks one
// operation touches. The tree must provide for_each_node with a Node that has raw_id() and raw_leaf().
nlohmann::json run_breakdown(const RunConfig& cfg, const CacheModel& model);

// One what-if layout (layout.hpp): an order, and the sizes in bytes the leaves and the other nodes would have.
struct LayoutSpec {
  std::string order = "built";  // a name from order_names()
  std::uint32_t leaf_bytes = 64;
  std::uint32_t node_bytes = 64;
};

// Builds the tree, traces sim_queries operations (as run_simulated does), and for each spec rewrites the trace as if
// the nodes were packed in that order at those sizes, then replays it through every model. Per layout it reports
// misses per operation for each model, the bytes the nodes would take, and the distinct blocks one operation
// touches (blocks of the first model's first level). Read-only operations only (locate, range, nn). Throws
// std::invalid_argument for an unknown order or an operation that changes the tree.
nlohmann::json run_layouts(const RunConfig& cfg, const std::vector<CacheModel>& models,
                           const std::vector<LayoutSpec>& specs);

// The tree variants this build knows, in the order to show them.
std::vector<std::string> variant_names();

// How a tree's locate cost changes as it is updated. Builds the tree (untraced), then for each fraction f of
// `fractions` (sorted, at most 4) has done 2 * round(f * n / 2) updates, alternating an erase of an original point
// and an insert of a fresh one so the size stays n, and after each traces sim_queries locates (queries as
// cfg.query_mode says, drawn from the points currently stored) and replays them through every model. Variants with a
// relayout() (tower32) get one more point, `relayout: true`, after a relayout at the last fraction, and the time it
// took. Throws std::invalid_argument for a csv distribution (it needs fresh points of the same kind).
nlohmann::json run_churn(const RunConfig& cfg, const std::vector<CacheModel>& models,
                         const std::vector<double>& fractions);

// What relayout() costs. On the uninstrumented compact32 tree (a Release build), `repeats` times on a fresh tree:
// times the first relayout of a freshly built tree ("fresh"), then of the same tree after n updates (erase-insert
// pairs, as run_churn) ("churned"), under the hardware counters. Per case: nodes, ms and counter values per node
// (medians over the repeats, `runs` lists them). A counter that could not be read is null.
nlohmann::json run_relayout(const RunConfig& cfg, int repeats, int pin_cpu);

// The tower32 tree (bulk_build) against nanoflann's kd-tree at n = cfg.n points: build time and memory, exact lookup,
// nearest neighbour, box and ball queries of several sizes and aspect ratios, and erase-insert pairs. Wall time and
// hardware counters per operation, the number of results, and for exact queries how many of 50 sampled queries
// disagree between the two (`mismatch`). Untraced, Release build. Queries come from cfg.query_mode. Points are
// generated, or (dist "csv") the first n distinct rows of the file are stored and the next n are held out for the update
// rows, so the file needs 2 * n distinct points (std::invalid_argument otherwise).
nlohmann::json run_kd(const RunConfig& cfg, int pin_cpu);

// Two applications on one point set, tower32 (bulk_build) against nanoflann's kd-tree (bench/app_workload.cpp,
// docs/datasets.md). The kd-tree's home: nearest neighbour of held-out points, and eps-neighbourhoods of stored points
// (about 10 and 100 points each). The quadtree's: 16:9 map windows of about 100, 1000 and 10,000 points, 32 x 32 heat
// maps over windows of about 1000 and 30,000 points, and n / 4 points moving by erase + insert, then windows and
// nearest neighbours on the changed trees. Window and radius sizes are found per data set so the result counts hit
// those targets. Needs 2 * n distinct points (n stored, n held out): from a csv, the first 2 * n distinct rows. Wall
// time and counters per query, results per query, and for exact queries how many of 50 sampled queries disagree
// between the two. Untraced, Release build.
nlohmann::json run_app(const RunConfig& cfg, int pin_cpu);

// What a range query costs per reported point on the tower32 tree (bulk_build): for boxes of side .001, .01, .1 and 1
// (as wide as the domain), counting and listing, wall time, cycles, instructions and mispredicted branches (medians
// over 5 passes). A counter that could not be read is null. Untraced, Release build. Queries come from cfg.query_mode.
nlohmann::json run_walk(const RunConfig& cfg, int pin_cpu);

// Where the time of a point query goes: wall time, cycles, instructions, branch misses, L1d, dTLB and last-level misses
// per query, for locate and nearest neighbour (eps 0) on tower32 and on nanoflann (leaf size cfg.kd_leaf), queries at
// stored points (medians over 5 passes). A counter that could not be read is null. Untraced, Release build.
nlohmann::json run_profile(const RunConfig& cfg, int pin_cpu);

// Rounds of u erase-insert pairs followed by one listing box query (side .01 and .1, queries at live points), on the
// tower32 tree, with the tree rebuilt every R pairs or never. Wall time per round, split into updates, the query and
// the rebuilds. Untraced, Release build. See docs/findings.md, "Updates and the sorted points".
nlohmann::json run_mixed(const RunConfig& cfg, int pin_cpu);

// What building the tower32 tree costs, in wall time (ms; medians over `repeats`, `runs` lists them): inserting the n
// points one by one into compact32 ("insert"), then relayout() of that tree ("relayout"), and bulk_build() of the same
// points into an empty tree ("bulk"). Release build, NullTracer.
nlohmann::json run_build(const RunConfig& cfg, int repeats, int pin_cpu);

// The cost of keeping the tower layout up to date, in wall time. On the uninstrumented compact32 tree, 4 * n updates
// (erase a random stored point, insert a fresh one, as run_churn) with a relayout() every `period` * n updates:
// `period` > 0 relays out every period * n updates (and once after the build), 0 only once after the build (tower32
// without rebuilds), < 0 never (compact32). Every n / 4 updates, 20000 locates are timed under the hardware counters,
// and the mean over these checkpoints is the cost of a search averaged over the run. Reports the update time without
// the relayouts, the relayout time shared among the updates, and the longest relayout (the pause an update that
// triggers it sees). One run, no repeats: the seeds are the repeats.
// With `rebuild`, every relayout is a rebuild() (bulk_build from the points) instead of relayout().
nlohmann::json run_amortize(const RunConfig& cfg, double period, int pin_cpu, bool rebuild = false);

// Runs `queries` operations on the uninstrumented tree under hardware
// counters, `repeats` times on a fresh tree. pin_cpu < 0 leaves affinity alone.
nlohmann::json run_hardware(const RunConfig& cfg, int repeats, int pin_cpu);

// The model of this machine plus one ideal-cache model per (B, M) pair.
std::vector<CacheModel> default_models(const MachineInfo& m, const std::vector<std::uint64_t>& blocks,
                                       const std::vector<std::uint64_t>& sizes);

// Wraps runs into a result document and, if dir is non-empty, writes it to
// dir/<host>-<timestamp>.json. Returns the document; sets *path when written.
nlohmann::json make_result(const MachineInfo& m, const std::string& label, nlohmann::json runs);
std::string save_result(const nlohmann::json& doc, const std::string& dir);

}  // namespace sqt
