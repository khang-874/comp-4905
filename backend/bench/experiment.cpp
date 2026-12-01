// The experiment runners declared in experiment.hpp: simulated, breakdown, layout, churn, hardware, relayout, amortize
// and build runs, plus the result-file helpers. Called by bench/main.cpp (CLI) and server/main.cpp (HTTP).

#include "experiment.hpp"

#include <sched.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <map>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>

#include "dataset.hpp"
#include "perf_counters.hpp"
#include "sqt/compact32_quadtree.hpp"
#include "sqt/compact_quadtree.hpp"

namespace sqt {

using nlohmann::json;

namespace {

constexpr int D = 2;  // the modes that are not templated on the dimension (everything but sim and breakdown)

// Median of v (mean of the two middle values for an even count); 0 for an empty vector.
double median(std::vector<double> v) {
  if (v.empty()) return 0;
  std::sort(v.begin(), v.end());
  return v.size() % 2 ? v[v.size() / 2] : 0.5 * (v[v.size() / 2 - 1] + v[v.size() / 2]);
}

// Operations at the start of a simulated run that only warm the cache. The small term keeps a product like
// 0.29 * 100 = 28.999... from rounding down to 28.
std::size_t warmup_ops(std::size_t ops, double frac) {
  return static_cast<std::size_t>(std::floor(static_cast<double>(ops) * frac + 1e-9));
}

// Bytes of a leaf: a tree with a separate leaf type says so, otherwise leaves are ordinary nodes.
template <class Tree>
constexpr std::size_t leaf_bytes() {
  if constexpr (requires { Tree::kLeafBytes; })
    return Tree::kLeafBytes;
  else
    return sizeof(typename Tree::Node);
}

template <class Tree, class Tracer, class Pt>
std::unique_ptr<Tree> build(const RunConfig& cfg, const std::vector<Pt>& pts, NodeAllocator& alloc, Tracer& tracer) {
  auto tree = std::make_unique<Tree>(alloc, tracer, cfg.seed);
  if constexpr (requires { tree->set_rebuild_threshold(0.5); })
    tree->set_rebuild_threshold(cfg.tomb_dead.empty() ? 0.5 : cfg.tomb_dead[0]);
  for (const auto& p : pts) tree->insert(p);
  if constexpr (requires { Tree::kRelayoutAfterBuild; })
    if (Tree::kRelayoutAfterBuild) tree->relayout();
  return tree;
}

}  // namespace

std::string validate(const RunConfig& cfg) {
  const auto& dists = distribution_names();
  if (cfg.dist != "csv" && std::find(dists.begin(), dists.end(), cfg.dist) == dists.end())
    return "unknown distribution: " + cfg.dist;
  if (cfg.dist == "csv" && cfg.csv.empty()) return "dist csv needs a file";
  if (cfg.dim != 2 && cfg.dim != 3) return "dim must be 2 or 3";
  if (cfg.dist == "csv") {
    try {
      const std::string err = csv_dim_error(cfg.csv, cfg.dim);
      if (!err.empty()) return err;
    } catch (const std::exception& e) {
      return e.what();
    }
  }
  if (!(cfg.warmup_frac >= 0 && cfg.warmup_frac < 1)) return "warmup_frac must be at least 0 and below 1";
  if (cfg.alloc != "malloc" && cfg.alloc != "arena" && cfg.alloc != "scatter") return "unknown allocator: " + cfg.alloc;
  if (cfg.variant != "baseline" && cfg.variant != "compact" && cfg.variant != "compact32" && cfg.variant != "tower32" &&
      cfg.variant != "tombstone32")
    return "unknown variant: " + cfg.variant;
  if (cfg.tomb_dead.empty()) return "tomb_dead needs at least one value";
  for (double f : cfg.tomb_dead)
    if (!(f <= 1)) return "tomb_dead must be at most 1 (negative for never)";
  if (cfg.variant != "baseline" && cfg.alloc != "arena")
    return "variant " + cfg.variant + " keeps its nodes in its own pools, so --alloc has no effect; use arena";
  for (const char* op : {"locate", "insert", "erase", "range", "range_ball", "range_critical", "nn"})
    if (cfg.op == op) return "";
  return "unknown operation: " + cfg.op;
}

json to_json(const CacheLevelConfig& c) {
  return {{"name", c.name}, {"block", c.block}, {"size", c.size}, {"assoc", c.assoc}};
}

json to_json(const MachineInfo& m) {
  json caches = json::array();
  for (const auto& c : m.caches) caches.push_back(to_json(c));
  return {{"host", m.host},   {"cpu", m.cpu}, {"kernel", m.kernel}, {"compiler", m.compiler},
          {"cores", m.cores}, {"thp", m.thp}, {"caches", caches},   {"caches_detected", m.caches_detected}};
}

json to_json(const RunConfig& cfg) {
  json j = {{"n", cfg.n},
            {"dist", cfg.dist},
            {"alloc", cfg.alloc},
            {"variant", cfg.variant},
            {"op", cfg.op},
            {"query_mode", cfg.query_mode},
            {"queries", cfg.queries},
            {"sim_queries", cfg.sim_queries},
            {"warmup_frac", cfg.warmup_frac},
            {"seed", cfg.seed},
            {"eps", cfg.eps},
            {"range_frac", cfg.range_frac}};
  if (cfg.variant == "tombstone32") j["tomb_dead"] = cfg.tomb_dead;  // negative: never rebuild
  if (cfg.dim != 2) j["dim"] = cfg.dim;                              // absent in older files (2)
  if (cfg.dist == "csv" && !cfg.dataset.empty()) {  // a data set of the user: which file, so a result names its data
    j["dataset"] = cfg.dataset;
    j["dataset_sha256"] = cfg.dataset_sha256;
  }
  return j;
}

namespace {

template <int D, template <int, class> class TreeT>
json simulated(const RunConfig& cfg, const std::vector<CacheModel>& models) {
  using Tree = TreeT<D, RecordingTracer>;
  auto pts = make_points<D>(cfg);
  auto alloc = make_allocator(cfg.alloc, sizeof(typename Tree::Node), 4 * pts.size() + 4 * cfg.sim_queries, cfg.seed);
  RecordingTracer tracer;
  tracer.enabled = false;
  auto tree = build<Tree>(cfg, pts, *alloc, tracer);
  json stats = tree_stats(*tree);

  auto operands = make_operands<D>(cfg, pts, cfg.sim_queries);
  tracer.enabled = true;
  for (const auto& p : operands) run_one(*tree, cfg, p);
  tracer.enabled = false;

  std::size_t ops = tracer.ops.size();
  std::size_t warm_ops = warmup_ops(ops, cfg.warmup_frac);
  // First event of the first counted operation. warm_ops < ops holds whenever ops > 0; the guard only keeps
  // tracer.ops[warm_ops] from reading past the end when there are no operations.
  std::size_t count_from = warm_ops < ops ? tracer.ops[warm_ops].first : 0;
  double counted = static_cast<double>(ops - warm_ops);

  json out = {{"tree", stats}, {"ops", ops}, {"warmup_ops", warm_ops}, {"models", json::array()}};
  for (const CacheModel& model : models) {
    SimResult r = simulate(tracer.events, model.levels, count_from);
    json levels = json::array(), miss = json::array();
    for (std::size_t i = 0; i < model.levels.size(); ++i) {
      levels.push_back(to_json(model.levels[i]));
      miss.push_back(counted > 0 ? static_cast<double>(r.misses[i]) / counted : 0.0);
    }
    out["models"].push_back({{"name", model.name},
                             {"levels", levels},
                             {"miss_per_op", miss},
                             {"access_per_op", counted > 0 ? static_cast<double>(r.accesses) / counted : 0.0}});
  }
  return out;
}

}  // namespace

namespace {

struct Share {
  double events = 0;
  std::vector<double> missed;  // missed[i]: events that missed cache level i
};

template <int D, template <int, class> class TreeT>
json breakdown(const RunConfig& cfg, const CacheModel& model) {
  using Tree = TreeT<D, RecordingTracer>;
  auto pts = make_points<D>(cfg);
  auto alloc = make_allocator(cfg.alloc, sizeof(typename Tree::Node), 4 * pts.size() + 4 * cfg.sim_queries, cfg.seed);
  RecordingTracer tracer;
  tracer.enabled = false;
  auto tree = build<Tree>(cfg, pts, *alloc, tracer);
  std::unordered_map<std::uint32_t, bool> is_leaf;
  tree->for_each_node([&](const auto& n) { is_leaf[n.raw_id()] = n.raw_leaf(); });

  auto operands = make_operands<D>(cfg, pts, cfg.sim_queries);
  tracer.enabled = true;
  for (const auto& p : operands) run_one(*tree, cfg, p);
  tracer.enabled = false;

  std::size_t ops = tracer.ops.size();
  std::size_t warm_ops = warmup_ops(ops, cfg.warmup_frac);
  if (warm_ops >= ops) return {{"ops", 0}};
  SimResult r = simulate(tracer.events, model.levels, tracer.ops[warm_ops].first);
  const std::size_t nlev = model.levels.size();
  const double counted = static_cast<double>(ops - warm_ops);
  const std::uint64_t block = std::max<std::uint64_t>(model.levels.empty() ? 64 : model.levels[0].block, 1);

  auto fresh = [&] { return Share{0, std::vector<double>(nlev, 0.0)}; };
  Share total = fresh(), kinds[2] = {fresh(), fresh()};
  std::map<int, Share> by_level, by_size;
  double distinct_nodes = 0, distinct_blocks = 0;
  for (std::size_t o = warm_ops; o < ops; ++o) {
    std::unordered_set<std::uint32_t> nodes;
    std::unordered_set<std::uint64_t> blocks;
    for (std::size_t e = tracer.ops[o].first; e < tracer.ops[o].first + tracer.ops[o].count; ++e) {
      const Event& ev = tracer.events[e];
      if (r.served[e] == kNotAnAccess) continue;
      auto add = [&](Share& s) {
        s.events += 1;
        for (std::size_t i = 0; i < nlev && i < r.served[e]; ++i) s.missed[i] += 1;
      };
      add(total);
      add(by_level.try_emplace(ev.level, fresh()).first->second);
      add(by_size.try_emplace(ev.size, fresh()).first->second);
      auto leaf = is_leaf.find(ev.node);
      add(kinds[leaf != is_leaf.end() && leaf->second ? 1 : 0]);
      nodes.insert(ev.node);
      blocks.insert(ev.addr / block);
    }
    distinct_nodes += static_cast<double>(nodes.size());
    distinct_blocks += static_cast<double>(blocks.size());
  }

  auto per_op = [&](const Share& s) {
    json missed = json::array();
    for (double m : s.missed) missed.push_back(m / counted);
    return json{{"events", s.events / counted}, {"misses", missed}};
  };
  auto keyed = [&](const std::map<int, Share>& m, const char* key) {
    json a = json::array();
    for (const auto& [k, s] : m) {
      json row = per_op(s);
      row[key] = k;
      a.push_back(std::move(row));
    }
    return a;
  };
  json levels = json::array();
  for (const auto& l : model.levels) levels.push_back(l.name);
  return {{"variant", cfg.variant},
          {"model", model.name},
          {"cache_levels", levels},
          {"ops", ops - warm_ops},
          {"total", per_op(total)},
          {"by_skip_level", keyed(by_level, "level")},
          {"by_kind", {{"internal", per_op(kinds[0])}, {"leaf", per_op(kinds[1])}}},
          {"by_bytes", keyed(by_size, "bytes")},
          {"distinct_nodes", distinct_nodes / counted},
          {"distinct_blocks", distinct_blocks / counted},
          {"node_bytes", sizeof(typename Tree::Node)},
          {"leaf_bytes", leaf_bytes<Tree>()},
          {"nodes", tree->node_count()},
          {"skip_levels", tree->levels()}};
}

// The 2D and 3D instantiations of a mode; only the simulated modes are wired for 3D (validate checks --dim).
template <template <int, class> class TreeT>
json simulated_dim(const RunConfig& cfg, const std::vector<CacheModel>& models) {
  return cfg.dim == 3 ? simulated<3, TreeT>(cfg, models) : simulated<2, TreeT>(cfg, models);
}
template <template <int, class> class TreeT>
json breakdown_dim(const RunConfig& cfg, const CacheModel& model) {
  return cfg.dim == 3 ? breakdown<3, TreeT>(cfg, model) : breakdown<2, TreeT>(cfg, model);
}

}  // namespace

json run_breakdown(const RunConfig& cfg, const CacheModel& model) {
  if (cfg.variant == "baseline") return breakdown_dim<SkipQuadtree>(cfg, model);
  if (cfg.variant == "compact") return breakdown_dim<CompactSkipQuadtree>(cfg, model);
  if (cfg.variant == "compact32") return breakdown_dim<Compact32SkipQuadtree>(cfg, model);
  if (cfg.variant == "tower32") return breakdown_dim<Tower32SkipQuadtree>(cfg, model);
  if (cfg.variant == "tombstone32") return breakdown_dim<Tombstone32SkipQuadtree>(cfg, model);
  throw std::invalid_argument("unknown variant: " + cfg.variant);
}

namespace {

// The nodes of the tree, with their links and current addresses, for layout.hpp. A tree with a roots() method
// (CompactSkipQuadtree) hands the links out through its NodeView; the baseline through its raw_* getters.
template <class Tree>
NodeTable node_table(const Tree& tree) {
  NodeTable t;
  if constexpr (requires { tree.roots(); }) {
    using Ref = typename Tree::Ref;
    std::unordered_map<Ref, std::uint32_t> index;
    std::vector<typename Tree::NodeView> views;
    tree.for_each_node([&](const auto& v) {
      index[v.id] = static_cast<std::uint32_t>(views.size());
      views.push_back(v);
    });
    auto idx = [&](Ref r) { return r == Tree::kNil ? kNone : index.at(r); };
    for (const auto& v : views) {
      LayoutNode ln;
      ln.id = v.id;
      ln.level = static_cast<std::uint8_t>(v.level);
      ln.leaf = v.leaf;
      ln.addr = v.addr;
      ln.parent = idx(v.parent);
      ln.down = idx(v.down);
      for (Ref c : v.child)
        if (c != Tree::kNil) ln.children.push_back(index.at(c));
      t.by_id[ln.id] = static_cast<std::uint32_t>(t.nodes.size());
      t.nodes.push_back(std::move(ln));
    }
    for (Ref r : tree.roots()) t.roots.push_back(index.at(r));
    return t;
  } else {
    using Node = typename Tree::Node;
    std::unordered_map<const Node*, std::uint32_t> index;
    tree.for_each_node([&](const Node& n) {
      LayoutNode ln;
      ln.id = n.raw_id();
      ln.level = n.raw_level();
      ln.leaf = n.raw_leaf();
      ln.addr = reinterpret_cast<std::uint64_t>(&n);
      index[&n] = static_cast<std::uint32_t>(t.nodes.size());
      t.by_id[ln.id] = index[&n];
      t.nodes.push_back(std::move(ln));
    });
    tree.for_each_node([&](const Node& n) {
      LayoutNode& ln = t.nodes[index.at(&n)];
      if (n.raw_parent()) ln.parent = index.at(n.raw_parent());
      if (n.raw_down()) ln.down = index.at(n.raw_down());
      for (const Node* c : n.raw_children())
        if (c) ln.children.push_back(index.at(c));
    });
    for (int level = 0; level < tree.levels(); ++level) t.roots.push_back(index.at(tree.root(level)));
    return t;
  }
}

template <template <int, class> class TreeT>
json layouts(const RunConfig& cfg, const std::vector<CacheModel>& models, const std::vector<LayoutSpec>& specs) {
  using Tree = TreeT<D, RecordingTracer>;
  auto pts = make_points<D>(cfg);
  auto alloc = make_allocator(cfg.alloc, sizeof(typename Tree::Node), 4 * pts.size() + 4 * cfg.sim_queries, cfg.seed);
  RecordingTracer tracer;
  tracer.enabled = false;
  auto tree = build<Tree>(cfg, pts, *alloc, tracer);
  NodeTable table = node_table(*tree);

  auto operands = make_operands<D>(cfg, pts, cfg.sim_queries);
  tracer.enabled = true;
  for (const auto& p : operands) run_one(*tree, cfg, p);
  tracer.enabled = false;

  std::size_t ops = tracer.ops.size();
  std::size_t warm_ops = warmup_ops(ops, cfg.warmup_frac);
  if (warm_ops >= ops) return {{"ops", 0}};
  std::size_t count_from = tracer.ops[warm_ops].first;
  double counted = static_cast<double>(ops - warm_ops);
  std::uint64_t block = 64;
  if (!models.empty() && !models[0].levels.empty()) block = std::max<std::uint64_t>(models[0].levels[0].block, 1);

  json out = {{"tree", tree_stats(*tree)}, {"ops", ops}, {"warmup_ops", warm_ops}, {"layouts", json::array()}};
  for (const LayoutSpec& spec : specs) {
    Order order{};
    parse_order(spec.order, &order);
    auto sequence = make_order(table, order);
    auto addr = pack(table, sequence, spec.leaf_bytes, spec.node_bytes);
    std::vector<Event> events = remap(tracer.events, table, addr, spec.leaf_bytes, spec.node_bytes);

    json ms = json::array();
    for (const CacheModel& model : models) {
      SimResult r = simulate(events, model.levels, count_from);
      json levels = json::array(), miss = json::array();
      for (std::size_t i = 0; i < model.levels.size(); ++i) {
        levels.push_back(to_json(model.levels[i]));
        miss.push_back(static_cast<double>(r.misses[i]) / counted);
      }
      ms.push_back({{"name", model.name}, {"levels", levels}, {"miss_per_op", miss}});
    }

    double distinct = 0;
    for (std::size_t o = warm_ops; o < ops; ++o) {
      std::unordered_set<std::uint64_t> blocks;
      for (std::size_t e = tracer.ops[o].first; e < tracer.ops[o].first + tracer.ops[o].count; ++e) {
        const Event& ev = events[e];
        if (ev.access == static_cast<std::uint8_t>(Access::Free)) continue;
        for (std::uint64_t b = ev.addr / block; b <= (ev.addr + std::max<std::uint16_t>(ev.size, 1) - 1) / block; ++b)
          blocks.insert(b);
      }
      distinct += static_cast<double>(blocks.size());
    }
    out["layouts"].push_back({{"order", spec.order},
                              {"leaf_bytes", spec.leaf_bytes},
                              {"node_bytes", spec.node_bytes},
                              {"bytes", packed_bytes(table, sequence, spec.leaf_bytes, spec.node_bytes)},
                              {"models", ms},
                              {"distinct_blocks", distinct / counted}});
  }
  return out;
}

}  // namespace

json run_layouts(const RunConfig& cfg, const std::vector<CacheModel>& models, const std::vector<LayoutSpec>& specs) {
  if (cfg.op == "insert" || cfg.op == "erase")
    throw std::invalid_argument(
        "layouts need a read-only operation (locate, range, range_ball, range_critical or nn), not " + cfg.op);
  for (const LayoutSpec& spec : specs) {
    Order order{};
    if (!parse_order(spec.order, &order)) throw std::invalid_argument("unknown layout order: " + spec.order);
    if (spec.leaf_bytes < 8 || spec.node_bytes < 8) throw std::invalid_argument("node sizes must be at least 8 bytes");
  }
  if (cfg.variant == "baseline") return layouts<SkipQuadtree>(cfg, models, specs);
  if (cfg.variant == "compact") return layouts<CompactSkipQuadtree>(cfg, models, specs);
  if (cfg.variant == "compact32") return layouts<Compact32SkipQuadtree>(cfg, models, specs);
  if (cfg.variant == "tower32") return layouts<Tower32SkipQuadtree>(cfg, models, specs);
  if (cfg.variant == "tombstone32") return layouts<Tombstone32SkipQuadtree>(cfg, models, specs);
  throw std::invalid_argument("unknown variant: " + cfg.variant);
}

namespace {

// Misses per locate of the tree as it is now: traces sim_queries locates and replays them through every model.
template <class Tree>
json churn_point(Tree& tree, RecordingTracer& tracer, const RunConfig& cfg, const std::vector<Point<D>>& live,
                 const std::vector<CacheModel>& models) {
  tracer.clear();
  tracer.enabled = true;
  for (const auto& q : generate_queries<D>(cfg.query_mode, live, cfg.sim_queries, cfg.seed + 3000)) tree.contains(q);
  tracer.enabled = false;
  std::size_t ops = tracer.ops.size();
  std::size_t warm_ops = warmup_ops(ops, cfg.warmup_frac);
  if (warm_ops >= ops) return {{"ops", 0}, {"models", json::array()}};
  std::size_t count_from = tracer.ops[warm_ops].first;
  double counted = static_cast<double>(ops - warm_ops);
  json ms = json::array();
  for (const CacheModel& model : models) {
    SimResult r = simulate(tracer.events, model.levels, count_from);
    json levels = json::array(), miss = json::array();
    for (std::size_t i = 0; i < model.levels.size(); ++i) {
      levels.push_back(to_json(model.levels[i]));
      miss.push_back(static_cast<double>(r.misses[i]) / counted);
    }
    ms.push_back({{"name", model.name}, {"levels", levels}, {"miss_per_op", miss}});
  }
  return {{"ops", ops - warm_ops}, {"models", ms}};
}

template <template <int, class> class TreeT>
json churn(const RunConfig& cfg, const std::vector<CacheModel>& models, const std::vector<double>& fractions) {
  using Tree = TreeT<D, RecordingTracer>;
  RunConfig pool_cfg = cfg;
  pool_cfg.n = 2 * cfg.n;  // the first n points are stored, the rest are fresh ones to insert
  auto all = make_points<D>(pool_cfg);
  std::vector<Point<D>> live(all.begin(), all.begin() + static_cast<std::ptrdiff_t>(cfg.n));
  std::vector<Point<D>> fresh(all.begin() + static_cast<std::ptrdiff_t>(cfg.n), all.end());
  auto alloc = make_allocator(cfg.alloc, sizeof(typename Tree::Node), 4 * all.size(), cfg.seed);
  RecordingTracer tracer;
  tracer.enabled = false;
  auto tree = build<Tree>(cfg, live, *alloc, tracer);

  std::vector<std::size_t> order(live.size());
  for (std::size_t i = 0; i < order.size(); ++i) order[i] = i;
  std::mt19937_64 rng(cfg.seed + 2000);
  std::shuffle(order.begin(), order.end(), rng);

  json out = {{"tree", tree_stats(*tree)}, {"points", json::array()}};
  std::size_t pairs_done = 0;
  std::size_t updates = 0;
  for (double f : fractions) {
    auto pairs = static_cast<std::size_t>(std::llround(f * static_cast<double>(cfg.n) / 2));
    for (; pairs_done < pairs && pairs_done < fresh.size(); ++pairs_done) {
      std::size_t i = order[pairs_done];
      tree->erase(live[i]);
      tree->insert(fresh[pairs_done]);
      live[i] = fresh[pairs_done];
    }
    updates = 2 * pairs_done;
    json pt = churn_point(*tree, tracer, cfg, live, models);
    pt["updates"] = updates;
    pt["fraction"] = f;
    out["points"].push_back(std::move(pt));
  }
  if constexpr (requires { tree->relayout(); }) {
    auto t0 = std::chrono::steady_clock::now();
    tree->relayout();
    double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    json pt = churn_point(*tree, tracer, cfg, live, models);
    pt["updates"] = updates;
    pt["fraction"] = fractions.empty() ? 0.0 : fractions.back();
    pt["relayout"] = true;
    pt["relayout_ms"] = ms;
    out["points"].push_back(std::move(pt));
  }
  return out;
}

}  // namespace

std::vector<std::string> variant_names() { return {"baseline", "compact", "compact32", "tower32", "tombstone32"}; }

json run_churn(const RunConfig& cfg, const std::vector<CacheModel>& models, const std::vector<double>& fractions) {
  if (cfg.dist == "csv") throw std::invalid_argument("updates need a generated distribution, not csv");
  for (std::size_t i = 0; i < fractions.size(); ++i)
    if (!(fractions[i] >= 0 && fractions[i] <= 4) || (i > 0 && fractions[i] < fractions[i - 1]))
      throw std::invalid_argument("update fractions must be sorted and between 0 and 4");
  if (cfg.variant == "baseline") return churn<SkipQuadtree>(cfg, models, fractions);
  if (cfg.variant == "compact") return churn<CompactSkipQuadtree>(cfg, models, fractions);
  if (cfg.variant == "compact32") return churn<Compact32SkipQuadtree>(cfg, models, fractions);
  if (cfg.variant == "tower32") return churn<Tower32SkipQuadtree>(cfg, models, fractions);
  if (cfg.variant == "tombstone32") return churn<Tombstone32SkipQuadtree>(cfg, models, fractions);
  throw std::invalid_argument("unknown variant: " + cfg.variant);
}

json run_simulated(const RunConfig& cfg, const std::vector<CacheModel>& models) {
  if (cfg.variant == "baseline") return simulated_dim<SkipQuadtree>(cfg, models);
  if (cfg.variant == "compact") return simulated_dim<CompactSkipQuadtree>(cfg, models);
  if (cfg.variant == "compact32") return simulated_dim<Compact32SkipQuadtree>(cfg, models);
  if (cfg.variant == "tower32") return simulated_dim<Tower32SkipQuadtree>(cfg, models);
  if (cfg.variant == "tombstone32") return simulated_dim<Tombstone32SkipQuadtree>(cfg, models);
  throw std::invalid_argument("unknown variant: " + cfg.variant);
}

namespace {

template <template <int, class> class TreeT>
json hardware(const RunConfig& cfg, int repeats, int pin_cpu) {
  using Tree = TreeT<D, NullTracer>;
  if (pin_cpu >= 0) {
    cpu_set_t set;
    CPU_ZERO(&set);
    CPU_SET(pin_cpu, &set);
    sched_setaffinity(0, sizeof(set), &set);
  }
  auto pts = make_points<D>(cfg);
  auto operands = make_operands<D>(cfg, pts, cfg.queries);
  double ops = static_cast<double>(std::max<std::size_t>(operands.size(), 1));

  PerfCounters counters;
  std::vector<std::string> names;
  std::vector<std::vector<double>> values, running;
  std::vector<double> ns;
  std::uint64_t checksum = 0;

  for (int rep = 0; rep < std::max(repeats, 1); ++rep) {
    auto alloc = make_allocator(cfg.alloc, sizeof(typename Tree::Node), 4 * pts.size() + 4 * operands.size(), cfg.seed);
    NullTracer tracer;
    auto tree = build<Tree>(cfg, pts, *alloc, tracer);

    auto t0 = std::chrono::steady_clock::now();
    counters.start();
    for (const auto& p : operands) checksum += run_one(*tree, cfg, p);
    counters.stop();
    auto t1 = std::chrono::steady_clock::now();

    ns.push_back(std::chrono::duration<double, std::nano>(t1 - t0).count() / ops);
    auto vals = counters.read();
    if (names.empty()) {
      for (const auto& v : vals) names.push_back(v.name);
      values.resize(vals.size());
      running.resize(vals.size());
    }
    for (std::size_t i = 0; i < vals.size(); ++i) {
      if (!vals[i].available) continue;
      values[i].push_back(vals[i].value / ops);
      running[i].push_back(vals[i].running);
    }
  }

  // A counter that could not be read is null, never zero.
  json cj = json::object();
  for (std::size_t i = 0; i < names.size(); ++i) {
    if (values[i].empty())
      cj[names[i]] = nullptr;
    else
      cj[names[i]] = {{"per_op", median(values[i])},
                      {"runs", values[i]},
                      {"min_running", *std::min_element(running[i].begin(), running[i].end())}};
  }
  json out = {
      {"ops", operands.size()}, {"repeats", std::max(repeats, 1)}, {"ns_per_op", median(ns)}, {"ns_per_op_runs", ns},
      {"counters", cj},         {"pinned_cpu", pin_cpu},           {"checksum", checksum}};
  if (!counters.any_available()) out["error"] = counters.error();
  return out;
}

}  // namespace

json run_hardware(const RunConfig& cfg, int repeats, int pin_cpu) {
  if (cfg.variant == "baseline") return hardware<SkipQuadtree>(cfg, repeats, pin_cpu);
  if (cfg.variant == "compact") return hardware<CompactSkipQuadtree>(cfg, repeats, pin_cpu);
  if (cfg.variant == "compact32") return hardware<Compact32SkipQuadtree>(cfg, repeats, pin_cpu);
  if (cfg.variant == "tower32") return hardware<Tower32SkipQuadtree>(cfg, repeats, pin_cpu);
  if (cfg.variant == "tombstone32") return hardware<Tombstone32SkipQuadtree>(cfg, repeats, pin_cpu);
  throw std::invalid_argument("unknown variant: " + cfg.variant);
}

namespace {

// Pins the calling thread to a CPU; a negative cpu leaves affinity alone.
void pin_to_cpu(int cpu) {
  if (cpu < 0) return;
  cpu_set_t set;
  CPU_ZERO(&set);
  CPU_SET(cpu, &set);
  sched_setaffinity(0, sizeof(set), &set);
}

// Times one relayout() under the counters. Returns {ms, counter values}.
template <class Tree>
std::pair<double, std::vector<CounterValue>> timed_relayout(Tree& tree, PerfCounters& counters) {
  auto t0 = std::chrono::steady_clock::now();
  counters.start();
  tree.relayout();
  counters.stop();
  auto t1 = std::chrono::steady_clock::now();
  return {std::chrono::duration<double, std::milli>(t1 - t0).count(), counters.read()};
}

struct RelayoutSamples {
  std::vector<double> ms;
  std::vector<std::string> names;
  std::vector<std::vector<double>> per_node;  // per counter, one value per repeat

  void add(double t_ms, const std::vector<CounterValue>& vals, double nodes) {
    ms.push_back(t_ms);
    if (names.empty()) {
      for (const auto& v : vals) names.push_back(v.name);
      per_node.resize(vals.size());
    }
    for (std::size_t i = 0; i < vals.size(); ++i)
      if (vals[i].available) per_node[i].push_back(vals[i].value / nodes);
  }

  json to_json(double nodes) const {
    json counters = json::object();
    for (std::size_t i = 0; i < names.size(); ++i)
      counters[names[i]] =
          per_node[i].empty() ? json(nullptr) : json{{"per_node", median(per_node[i])}, {"runs", per_node[i]}};
    return {{"nodes", nodes},
            {"ms", median(ms)},
            {"ms_runs", ms},
            {"ns_per_node", median(ms) * 1e6 / nodes},
            {"counters", counters}};
  }
};

}  // namespace

json run_relayout(const RunConfig& cfg, int repeats, int pin_cpu) {
  if (cfg.dist == "csv") throw std::invalid_argument("relayout runs need a generated distribution, not csv");
  if (cfg.alloc != "arena") throw std::invalid_argument("relayout runs need --alloc arena");
  using Tree = Compact32SkipQuadtree<D, NullTracer>;
  pin_to_cpu(pin_cpu);
  RunConfig pool_cfg = cfg;
  pool_cfg.n = 2 * cfg.n;  // the first n points are stored, the rest are fresh ones to insert
  auto all = make_points<D>(pool_cfg);
  std::vector<Point<D>> live(all.begin(), all.begin() + static_cast<std::ptrdiff_t>(cfg.n));
  std::vector<Point<D>> fresh(all.begin() + static_cast<std::ptrdiff_t>(cfg.n), all.end());

  PerfCounters counters;
  RelayoutSamples fresh_s, again_s, churned_s;
  double nodes = 0, churned_nodes = 0;
  for (int rep = 0; rep < std::max(repeats, 1); ++rep) {
    auto alloc = make_allocator(cfg.alloc, sizeof(Tree::Node), 4 * all.size(), cfg.seed);
    NullTracer tracer;
    Tree tree(*alloc, tracer, cfg.seed);
    for (const auto& p : live) tree.insert(p);
    nodes = static_cast<double>(tree.node_count());
    auto [ms, vals] = timed_relayout(tree, counters);
    fresh_s.add(ms, vals, nodes);
    std::tie(ms, vals) = timed_relayout(tree, counters);  // already in tower order
    again_s.add(ms, vals, nodes);

    // n updates: erase an original point and insert a fresh one, n / 2 times.
    std::vector<std::size_t> order(live.size());
    for (std::size_t i = 0; i < order.size(); ++i) order[i] = i;
    std::mt19937_64 rng(cfg.seed + 2000);
    std::shuffle(order.begin(), order.end(), rng);
    for (std::size_t k = 0; k < cfg.n / 2 && k < fresh.size(); ++k) {
      tree.erase(live[order[k]]);
      tree.insert(fresh[k]);
    }
    churned_nodes = static_cast<double>(tree.node_count());
    std::tie(ms, vals) = timed_relayout(tree, counters);
    churned_s.add(ms, vals, churned_nodes);
  }
  json out = {{"fresh", fresh_s.to_json(nodes)},
              {"again", again_s.to_json(nodes)},
              {"churned", churned_s.to_json(churned_nodes)},
              {"repeats", std::max(repeats, 1)},
              {"pinned_cpu", pin_cpu}};
  if (!counters.any_available()) out["error"] = counters.error();
  return out;
}

json run_amortize(const RunConfig& cfg, double period, int pin_cpu, bool rebuild) {
  if (cfg.dist == "csv") throw std::invalid_argument("amortize runs need a generated distribution, not csv");
  if (cfg.alloc != "arena") throw std::invalid_argument("amortize runs need --alloc arena");
  using Tree = Compact32SkipQuadtree<D, NullTracer>;
  pin_to_cpu(pin_cpu);
  const std::size_t n = cfg.n;
  const std::size_t total = 4 * n;                           // updates
  const std::size_t step = std::max<std::size_t>(n / 4, 2);  // updates between checkpoints, even
  std::size_t every = period > 0 ? std::max<std::size_t>(2, static_cast<std::size_t>(period * double(n))) : 0;
  every -= every % 2;  // updates come in erase-insert pairs
  RunConfig pool_cfg = cfg;
  pool_cfg.n = 3 * n;  // n stored, 2n fresh: one fresh point per erase-insert pair
  auto all = make_points<D>(pool_cfg);
  std::vector<Point<D>> live(all.begin(), all.begin() + static_cast<std::ptrdiff_t>(n));
  std::vector<Point<D>> fresh(all.begin() + static_cast<std::ptrdiff_t>(n), all.end());
  auto alloc = make_allocator(cfg.alloc, sizeof(Tree::Node), 8 * all.size(), cfg.seed);
  NullTracer tracer;
  Tree tree(*alloc, tracer, cfg.seed);
  for (const auto& p : live) tree.insert(p);

  PerfCounters counters;
  using Clock = std::chrono::steady_clock;
  auto since_ms = [](Clock::time_point t0) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
  };
  double relayout_ms = 0, max_pause_ms = 0, update_ms = 0;
  std::size_t relayouts = 0;
  auto relayout = [&] {
    auto t0 = Clock::now();
    if (rebuild)
      tree.rebuild();
    else
      tree.relayout();
    double ms = since_ms(t0);
    relayout_ms += ms;
    max_pause_ms = std::max(max_pause_ms, ms);
    ++relayouts;
  };
  if (period >= 0) relayout();  // tower32: laid out once after the build

  std::mt19937_64 rng(cfg.seed + 2000);
  std::size_t checkpoints = 0;
  double loc_ns = 0, loc_l1 = 0, loc_llc = 0, loc_tlb = 0;
  bool have_counters = true;
  json cps = json::array();
  std::uint64_t checksum = 0;
  for (std::size_t done = 0; done < total; done += step) {
    // The tree as it is now: time and count a batch of locates.
    auto qs = generate_queries<D>(cfg.query_mode, live, 20000, cfg.seed + 3000 + done);
    auto t0 = Clock::now();
    counters.start();
    for (const auto& q : qs) checksum += tree.contains(q);
    counters.stop();
    double ns = since_ms(t0) * 1e6 / double(qs.size());
    auto vals = counters.read();
    json cp = {{"updates", done}, {"ns_per_locate", ns}};
    loc_ns += ns;
    ++checkpoints;
    for (const auto& v : vals) {
      if (!v.available) {
        have_counters = false;
        continue;
      }
      double per = v.value / double(qs.size());
      cp[v.name] = per;
      if (v.name == "L1d-load-misses") loc_l1 += per;
      if (v.name == "LLC-load-misses") loc_llc += per;
      if (v.name == "dTLB-load-misses") loc_tlb += per;
    }
    cps.push_back(std::move(cp));
    // The next `step` updates, with a relayout at every multiple of `every`.
    auto tu = Clock::now();
    for (std::size_t k = 0; k < step / 2; ++k) {
      std::size_t u = done + 2 * k;
      if (every && u > 0 && u % every == 0) {
        update_ms += since_ms(tu);
        relayout();
        tu = Clock::now();
      }
      std::size_t i = static_cast<std::size_t>(rng() % live.size());
      tree.erase(live[i]);
      tree.insert(fresh[(done / 2 + k) % fresh.size()]);
      live[i] = fresh[(done / 2 + k) % fresh.size()];
    }
    update_ms += since_ms(tu);
  }
  double upd = double(total);
  json loc = {{"ns", loc_ns / double(checkpoints)}, {"checkpoints", cps}};
  if (have_counters) {
    loc["L1d-load-misses"] = loc_l1 / double(checkpoints);
    loc["LLC-load-misses"] = loc_llc / double(checkpoints);
    loc["dTLB-load-misses"] = loc_tlb / double(checkpoints);
  }
  return {{"period", period},
          {"rebuild", rebuild},
          {"updates", total},
          {"relayouts", relayouts},
          {"update_ns", update_ms * 1e6 / upd},
          {"relayout_ns_per_update", relayout_ms * 1e6 / upd},
          {"relayout_ms_total", relayout_ms},
          {"max_pause_ms", max_pause_ms},
          {"locate", loc},
          {"pinned_cpu", pin_cpu},
          {"checksum", checksum}};
}

json run_build(const RunConfig& cfg, int repeats, int pin_cpu) {
  if (cfg.dist == "csv") throw std::invalid_argument("build runs need a generated distribution, not csv");
  if (cfg.alloc != "arena") throw std::invalid_argument("build runs need --alloc arena");
  using Tree = Compact32SkipQuadtree<D, NullTracer>;
  pin_to_cpu(pin_cpu);
  auto pts = make_points<D>(cfg);
  using Clock = std::chrono::steady_clock;
  auto since_ms = [](Clock::time_point t0) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
  };
  std::vector<double> ins, rel, bulk;
  std::size_t nodes = 0;
  for (int rep = 0; rep < std::max(repeats, 1); ++rep) {
    auto alloc = make_allocator(cfg.alloc, sizeof(Tree::Node), 4 * pts.size(), cfg.seed);
    NullTracer tracer;
    {
      Tree t(*alloc, tracer, cfg.seed);
      auto t0 = Clock::now();
      for (const auto& p : pts) t.insert(p);
      ins.push_back(since_ms(t0));
      t0 = Clock::now();
      t.relayout();
      rel.push_back(since_ms(t0));
    }
    Tree t(*alloc, tracer, cfg.seed);
    auto t0 = Clock::now();
    t.bulk_build(pts);
    bulk.push_back(since_ms(t0));
    nodes = t.node_count();
  }
  auto entry = [&](const std::vector<double>& v) { return json{{"ms", median(v)}, {"runs", v}}; };
  return {{"points", pts.size()},   {"nodes", nodes},      {"insert", entry(ins)},
          {"relayout", entry(rel)}, {"bulk", entry(bulk)}, {"repeats", std::max(repeats, 1)},
          {"pinned_cpu", pin_cpu}};
}

std::vector<CacheModel> default_models(const MachineInfo& m, const std::vector<std::uint64_t>& blocks,
                                       const std::vector<std::uint64_t>& sizes) {
  std::vector<CacheModel> models{{"machine", m.caches}};
  for (auto b : blocks)
    for (auto s : sizes)
      if (s >= b) models.push_back({"ideal B=" + std::to_string(b) + " M=" + std::to_string(s), ideal_cache(b, s)});
  return models;
}

json make_result(const MachineInfo& m, const std::string& label, json runs) {
  std::time_t now = std::time(nullptr);
  char stamp[32];
  std::strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%S", std::localtime(&now));
  return {{"schema", 1}, {"label", label}, {"created", stamp}, {"machine", to_json(m)}, {"runs", std::move(runs)}};
}

std::string save_result(const json& doc, const std::string& dir) {
  std::filesystem::create_directories(dir);
  std::string stamp = doc.value("created", "run");
  std::replace(stamp.begin(), stamp.end(), ':', '-');
  std::string host = doc["machine"].value("host", "host");
  std::string path = dir + "/" + host + "-" + stamp + ".json";
  std::ofstream(path) << doc.dump(1) << "\n";
  return path;
}

}  // namespace sqt
