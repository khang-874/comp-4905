// HTTP backend for the visualizer. Holds one tree (the "session") in memory
// and exposes it as JSON; see docs/api.md.
//
//   sqt_server [--host 127.0.0.1] [--port 8080] [--static frontend/dist] [--results results]

#include <httplib.h>
#include <sys/resource.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <nlohmann/json.hpp>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <unordered_map>
#include <variant>
#include <vector>

#include "dataset.hpp"
#include "experiment.hpp"
#include "sqt/compact32_quadtree.hpp"
#include "tree_dump.hpp"

using namespace sqt;
using nlohmann::json;

namespace {

constexpr int D = 2;
using BaselineTree = SkipQuadtree<D, RecordingTracer>;
using Compact32Tree = Compact32SkipQuadtree<D, RecordingTracer>;
using Tower32Tree = Tower32SkipQuadtree<D, RecordingTracer>;

// Largest trace returned to the browser in one response.
constexpr std::size_t kMaxEvents = 400000;
constexpr std::size_t kMaxPoints = 10000000;
constexpr double kUnit = 1.0 / 4294967296.0;  // grid coordinate -> [0, 1)

struct Session {
  RunConfig cfg;
  std::vector<Point<D>> pts;
  std::unique_ptr<NodeAllocator> alloc;
  RecordingTracer tracer;
  // The tree of the variant that was built; monostate before the first build.
  std::variant<std::monostate, std::unique_ptr<BaselineTree>, std::unique_ptr<Compact32Tree>,
               std::unique_ptr<Tower32Tree>>
      tree;
  // Per traced operation: what was asked and what came back.
  json op_info = json::array();
  std::uint64_t tree_version = 0;
};

struct BadRequest : std::runtime_error {
  using std::runtime_error::runtime_error;
};

Point<D> point_from(const json& j) {
  if (!j.is_array() || j.size() != D) throw BadRequest("point must be an array of 2 numbers in [0, 1)");
  Point<D> p;
  for (int d = 0; d < D; ++d) p[static_cast<std::size_t>(d)] = to_coord(j[static_cast<std::size_t>(d)].get<double>());
  return p;
}

json point_json(const Point<D>& p) {
  json a = json::array();
  for (Coord c : p) a.push_back(static_cast<double>(c) * kUnit);
  return a;
}

RunConfig config_from(const json& j, RunConfig cfg = {}) {
  cfg.dim = j.value("dim", cfg.dim);
  cfg.n = j.value("n", cfg.n);
  cfg.dist = j.value("dist", cfg.dist);
  cfg.alloc = j.value("alloc", cfg.alloc);
  cfg.variant = j.value("variant", cfg.variant);
  cfg.op = j.value("op", cfg.op);
  cfg.query_mode = j.value("query_mode", cfg.query_mode);
  cfg.queries = j.value("queries", cfg.queries);
  cfg.sim_queries = j.value("sim_queries", cfg.sim_queries);
  cfg.warmup_frac = j.value("warmup_frac", cfg.warmup_frac);
  cfg.seed = j.value("seed", cfg.seed);
  cfg.eps = j.value("eps", cfg.eps);
  cfg.range_frac = j.value("range_frac", cfg.range_frac);
  cfg.shortcut = j.value("shortcut", cfg.shortcut);
  cfg.kd_leaf = j.value("kd_leaf", cfg.kd_leaf);
  cfg.overlay = j.value("overlay", cfg.overlay);
  cfg.pcl = j.value("pcl", cfg.pcl);
  cfg.pcl_depth = j.value("pcl_depth", cfg.pcl_depth);
  // A depth-23 octree of 1,000,000 points takes 3.2 GB (16 levels: 1.9 GB), so the page is held to 16; the command line
  // allows 23.
  if (cfg.pcl_depth < 0 || cfg.pcl_depth > 16)
    throw BadRequest("pcl_depth must be between 0 and 16 here (a deeper octree needs several GB; sqt_bench allows 23)");
  if (cfg.kd_leaf < 1 || cfg.kd_leaf > 1000) throw BadRequest("kd_leaf must be between 1 and 1000");
  if (cfg.n > kMaxPoints) throw BadRequest("n is too large");
  if (std::string err = validate(cfg); !err.empty()) throw BadRequest(err);
  return cfg;
}

std::vector<CacheLevelConfig> levels_from(const json& j, const MachineInfo& machine) {
  std::string model = j.value("model", "machine");
  if (model == "machine") return machine.caches;
  if (model == "ideal") {
    std::uint64_t b = j.value("B", std::uint64_t{64}), m = j.value("M", std::uint64_t{32768});
    if (b == 0 || m < b) throw BadRequest("need 0 < B <= M");
    return ideal_cache(b, m);
  }
  if (model == "hierarchy") {
    std::vector<CacheLevelConfig> levels;
    for (const auto& l : j.at("levels")) {
      CacheLevelConfig c{l.value("name", "L" + std::to_string(levels.size() + 1)), l.at("block").get<std::uint64_t>(),
                         l.at("size").get<std::uint64_t>(), l.value("assoc", 0u)};
      if (c.block == 0 || c.size < c.block) throw BadRequest("need 0 < block <= size for every level");
      levels.push_back(c);
    }
    if (levels.empty() || levels.size() > 8) throw BadRequest("need 1 to 8 cache levels");
    return levels;
  }
  throw BadRequest("unknown model: " + model);
}

// Builds a tree of class TreeT into the session, the way the experiments do: points inserted one by one, and for
// tower32 one relayout() after the build.
template <class TreeT>
std::unique_ptr<TreeT> build_tree(Session& s, const RunConfig& cfg) {
  s.alloc = make_allocator(cfg.alloc, sizeof(typename TreeT::Node), 4 * s.pts.size() + 4096, cfg.seed);
  auto tree = std::make_unique<TreeT>(*s.alloc, s.tracer, cfg.seed);
  for (const auto& p : s.pts) tree->insert(p);
  if constexpr (requires { TreeT::kRelayoutAfterBuild; })
    if (TreeT::kRelayoutAfterBuild) tree->relayout();
  return tree;
}

// Calls f(tree) on the session's tree, whatever its variant.
template <class F>
json with_tree(const Session& s, F&& f) {
  return std::visit(
      [&](const auto& t) -> json {
        if constexpr (std::is_same_v<std::decay_t<decltype(t)>, std::monostate>)
          throw BadRequest("no tree yet: POST /api/build first");
        else
          return f(*t);
      },
      s.tree);
}

json build_session(Session& s, const json& body) {
  RunConfig cfg = config_from(body);
  if (cfg.dim != 2) throw BadRequest("the Quadtree tab's session is 2D; a 3D tree comes from POST /api/tree3");
  // The tree dump, the trace and the views are generic over these three variants; the Quadtree tab was not checked
  // against `compact`.
  if (cfg.variant != "baseline" && cfg.variant != "compact32" && cfg.variant != "tower32")
    throw BadRequest("the Quadtree tab shows baseline, compact32 and tower32; use a sweep for other variants");
  auto t0 = std::chrono::steady_clock::now();
  s.tree = std::monostate{};
  s.tracer.clear();
  s.op_info = json::array();
  s.cfg = cfg;
  s.pts = make_points<D>(cfg);
  s.tracer.enabled = false;
  if (cfg.variant == "baseline")
    s.tree = build_tree<BaselineTree>(s, cfg);
  else if (cfg.variant == "compact32")
    s.tree = build_tree<Compact32Tree>(s, cfg);
  else
    s.tree = build_tree<Tower32Tree>(s, cfg);
  ++s.tree_version;
  double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
  json out = with_tree(s, [](const auto& tree) { return tree_stats(tree); });
  out["config"] = to_json(cfg);
  out["build_ms"] = ms;
  out["tree_version"] = s.tree_version;
  return out;
}

// Every node, column-oriented; see tree_dump.hpp. Coordinates are in [0, 1).
json tree_json(const Session& s) {
  json out = with_tree(s, [](const auto& tree) { return tree_dump(tree); });
  out["tree_version"] = s.tree_version;
  out["variant"] = s.cfg.variant;
  return out;
}

template <class Tree>
json run_ops_on(Session& s, Tree& tree, const json& body) {
  RunConfig cfg = config_from(body, s.cfg);
  std::size_t count = std::clamp<std::size_t>(body.value("count", std::size_t{1}), 1, 100000);
  std::vector<Point<D>> operands;
  if (body.contains("point")) {
    operands.push_back(point_from(body["point"]));
  } else {
    cfg.seed = body.value("op_seed", cfg.seed);
    operands = make_operands<D>(cfg, s.pts, count);
  }

  s.tracer.clear();
  s.op_info = json::array();
  s.tracer.enabled = true;
  bool mutated = false;
  for (const auto& p : operands) {
    json info = {{"type", cfg.op}, {"point", point_json(p)}};
    if (cfg.op == "range_ball" || cfg.op == "range_critical") {
      info["reported"] = cfg.op == "range_ball" ? tree.approx_range_ball(p, ball_radius(cfg), cfg.eps)
                                                : tree.approx_range_ball_critical(p, ball_radius(cfg), cfg.eps);
      info["radius"] = ball_radius(cfg) * kUnit;
    } else
      switch (cfg.op[0]) {
        case 'l':
          info["found"] = tree.contains(p);
          break;
        case 'i':
          if ((info["changed"] = tree.insert(p))) s.pts.push_back(p), mutated = true;
          break;
        case 'e':
          if ((info["changed"] = tree.erase(p))) mutated = true;
          break;
        case 'r': {
          Box<D> b = box_around<D>(p, cfg.range_frac);
          info["reported"] = tree.approx_range(b, cfg.eps);
          info["box"] = {static_cast<double>(b.lo[0]) * kUnit, static_cast<double>(b.lo[1]) * kUnit,
                         static_cast<double>(b.hi[0]) * kUnit, static_cast<double>(b.hi[1]) * kUnit};
          break;
        }
        default: {
          auto r = tree.approx_nn(p, cfg.eps);
          info["nearest"] = r ? point_json(*r) : json(nullptr);
        }
      }
    const OpRecord& rec = s.tracer.ops.back();
    info["first"] = rec.first;
    info["count"] = rec.count;
    s.op_info.push_back(std::move(info));
    if (s.tracer.events.size() >= kMaxEvents) break;
  }
  s.tracer.enabled = false;
  if (mutated) {
    ++s.tree_version;
    if (cfg.op == "erase") {
      // Keep the point list in step with the tree for later "data" queries.
      std::set<Point<D>> gone(operands.begin(), operands.end());
      std::erase_if(s.pts, [&](const Point<D>& p) { return gone.count(p) > 0; });
    }
  }

  const auto& ev = s.tracer.events;
  json addr = json::array(), node = json::array(), op = json::array(), size = json::array(), level = json::array(),
       access = json::array();
  for (const Event& e : ev) {
    addr.push_back(e.addr);
    node.push_back(e.node);
    op.push_back(e.op);
    size.push_back(e.size);
    level.push_back(e.level);
    access.push_back(e.access);
  }
  return {
      {"ops", s.op_info},
      {"requested", operands.size()},
      {"tree_version", s.tree_version},
      {"tree", tree_stats(tree)},
      {"events", {{"addr", addr}, {"node", node}, {"op", op}, {"size", size}, {"level", level}, {"access", access}}}};
}

json run_ops(Session& s, const json& body) {
  return with_tree(s, [&](auto& tree) { return run_ops_on(s, tree, body); });
}

// Replays the current trace through a cache model.
json simulate_session(const Session& s, const json& body, const MachineInfo& machine) {
  auto levels = levels_from(body, machine);
  SimResult r = simulate(s.tracer.events, levels);
  const auto& ev = s.tracer.events;
  std::size_t nlev = levels.size();

  json lv = json::array();
  for (const auto& l : levels) lv.push_back(to_json(l));

  // Misses of the first cache level, grouped three ways.
  std::vector<std::uint64_t> op_miss(s.tracer.ops.size(), 0), op_acc(s.tracer.ops.size(), 0);
  std::map<int, std::pair<std::uint64_t, std::uint64_t>> by_level;                     // skip level -> accesses, misses
  std::unordered_map<std::uint32_t, std::pair<std::uint32_t, std::uint32_t>> by_node;  // node -> accesses, misses
  for (std::size_t i = 0; i < ev.size(); ++i) {
    if (r.served[i] == kNotAnAccess) continue;
    bool miss = r.served[i] > 0;
    ++op_acc[ev[i].op];
    op_miss[ev[i].op] += miss;
    auto& l = by_level[ev[i].level];
    ++l.first;
    l.second += miss;
    auto& n = by_node[ev[i].node];
    ++n.first;
    n.second += miss;
  }
  json jl = json::array();
  for (const auto& [lvl, v] : by_level) jl.push_back({{"level", lvl}, {"accesses", v.first}, {"misses", v.second}});
  json nid = json::array(), nacc = json::array(), nmiss = json::array();
  for (const auto& [id, v] : by_node) {
    nid.push_back(id);
    nacc.push_back(v.first);
    nmiss.push_back(v.second);
  }
  return {{"levels", lv},
          {"memory", nlev},
          {"served", r.served},
          {"accesses", r.accesses},
          {"misses", r.misses},
          {"op_misses", op_miss},
          {"op_accesses", op_acc},
          {"by_skip_level", jl},
          {"by_node", {{"id", nid}, {"accesses", nacc}, {"misses", nmiss}}}};
}

// A small 3D tree and the path of one query, built from the request alone (no session, no trace kept): the nodes as
// in GET /api/tree (with a z column), the nodes the query reads in order, and how many 64-byte lines they lie in.
template <template <int, class> class TreeT>
json tree3_with(const RunConfig& cfg, const json& body) {
  using Tree = TreeT<3, RecordingTracer>;
  auto pts = make_points<3>(cfg);
  auto alloc = make_allocator(cfg.alloc, sizeof(typename Tree::Node), 4 * pts.size() + 4096, cfg.seed);
  RecordingTracer tracer;
  tracer.enabled = false;
  Tree tree(*alloc, tracer, cfg.seed);
  for (const auto& p : pts) tree.insert(p);
  if constexpr (requires { Tree::kRelayoutAfterBuild; })
    if (Tree::kRelayoutAfterBuild) tree.relayout();
  json out = tree_dump(tree);

  Point<3> q;
  if (body.contains("point")) {
    const auto& j = body["point"];
    if (!j.is_array() || j.size() != 3) throw BadRequest("point must be an array of 3 numbers in [0, 1)");
    for (std::size_t d = 0; d < 3; ++d) q[d] = to_coord(j[d].get<double>());
  } else {
    q = make_operands<3>(cfg, pts, 1)[0];
  }
  tracer.enabled = true;
  json info = {{"type", cfg.op}};
  if (cfg.op == "locate") {
    info["found"] = tree.contains(q);
  } else if (cfg.op == "nn") {
    auto r = tree.approx_nn(q, cfg.eps);
    info["nearest"] = r ? json::array({static_cast<double>((*r)[0]) * kUnit, static_cast<double>((*r)[1]) * kUnit,
                                       static_cast<double>((*r)[2]) * kUnit})
                        : json(nullptr);
  } else if (cfg.op == "range") {
    Box<3> b = box_around<3>(q, cfg.range_frac);
    info["reported"] = tree.approx_range(b, cfg.eps);
    info["box"] = {static_cast<double>(b.lo[0]) * kUnit, static_cast<double>(b.lo[1]) * kUnit,
                   static_cast<double>(b.lo[2]) * kUnit, static_cast<double>(b.hi[0]) * kUnit,
                   static_cast<double>(b.hi[1]) * kUnit, static_cast<double>(b.hi[2]) * kUnit};
  } else {
    throw BadRequest("the 3D view runs locate, nn and range");
  }
  tracer.enabled = false;
  info["point"] = {static_cast<double>(q[0]) * kUnit, static_cast<double>(q[1]) * kUnit,
                   static_cast<double>(q[2]) * kUnit};
  json touched = json::array(), reads = json::array();
  std::set<std::uint32_t> seen;
  std::set<std::uint64_t> lines;
  for (const Event& e : tracer.events) {
    if (e.access > 1) continue;  // reads and writes only; allocations and frees are not accesses
    if (seen.insert(e.node).second) touched.push_back(e.node);
    reads.push_back(e.node);
    for (std::uint64_t l = e.addr / 64; l <= (e.addr + (e.size ? e.size - 1 : 0)) / 64; ++l) lines.insert(l);
  }
  info["touched"] = touched;  // distinct nodes, first read first
  info["reads"] = reads;      // every access, in order
  info["lines"] = lines.size();
  out["query"] = info;
  out["variant"] = cfg.variant;
  out["config"] = to_json(cfg);
  return out;
}

json tree3_json(const json& body) {
  RunConfig cfg = config_from(body);
  cfg.dim = 3;
  if (cfg.n > 20000) throw BadRequest("the 3D view is limited to 20,000 points");
  if (cfg.dist == "csv") throw BadRequest("csv files are 2D");
  if (cfg.variant == "baseline") return tree3_with<SkipQuadtree>(cfg, body);
  if (cfg.variant == "compact32") return tree3_with<Compact32SkipQuadtree>(cfg, body);
  if (cfg.variant == "tower32") return tree3_with<Tower32SkipQuadtree>(cfg, body);
  throw BadRequest("the 3D view shows baseline, compact32 and tower32");
}

// nanoflann's kd-tree against the tower32 tree at cfg.n points (sqt_bench --mode kd). Not pinned to a CPU: the server
// does not choose one, so these numbers are noisier than the command line's.
json kd_run(const RunConfig& cfg) {
  if (cfg.n > 2000000) throw BadRequest("the kd-tree comparison is limited to 2,000,000 points");
  try {
    return run_kd(cfg, -1);
  } catch (const std::invalid_argument& e) {
    throw BadRequest(e.what());
  }
}

json dataset_json(const DatasetInfo& d) {
  const auto& r = d.report;
  return {{"name", d.name},
          {"source", d.source},
          {"rows", r.lines},
          {"distinct", r.distinct},
          {"duplicates", r.duplicates},
          {"max_n", r.max_n},
          {"extent", r.extent},
          {"sha256", r.sha256},
          {"bytes", r.bytes},
          {"dim", r.dim},
          {"lo", std::vector<double>(r.lo.begin(), r.lo.begin() + r.dim)},
          {"hi", std::vector<double>(r.hi.begin(), r.hi.begin() + r.dim)}};
}

// A data set of the user's (an upload or a preset, `body["dataset"]`) instead of generated distributions: checks the
// request against the file and sets csv, dim, dataset and dataset_sha256 on `base` (which config_from validates: the
// path comes from the server's own list, never the request). The caller then uses the distribution "csv". Returns the
// file, or nothing when the request names no data set. Throws BadRequest.
std::optional<DatasetInfo> apply_dataset(const json& body, RunConfig& base, const std::string& data_dir,
                                         const std::vector<std::size_t>& ns = {}) {
  const std::string dataset = body.value("dataset", "");
  if (dataset.empty()) return std::nullopt;
  if (body.contains("dists")) throw BadRequest("give either dists or dataset, not both");
  DatasetInfo file;
  try {
    file = find_dataset(data_dir, dataset);
  } catch (const DatasetError& e) {
    throw BadRequest(e.what());
  }
  for (std::size_t n : ns.empty() ? std::vector<std::size_t>{base.n} : ns)
    if (n > file.report.max_n)
      throw BadRequest("this data set allows at most " + std::to_string(file.report.max_n) +
                       " points per run (it has " + std::to_string(file.report.distinct) +
                       " distinct points, and a run needs n stored plus n held out)");
  // The dimension is the file's (its number of columns); a request that says otherwise is a mistake, not a
  // projection.
  if (body.contains("dim") && body["dim"].get<int>() != file.report.dim)
    throw BadRequest("this data set is " + std::to_string(file.report.dim) + "D; a 3D file is never projected onto 2D");
  base.dim = file.report.dim;
  base.csv = file.path;
  base.dataset = file.name;
  base.dataset_sha256 = file.report.sha256;
  return file;
}

// The kd-tree comparison for every distribution and query mode asked for, as a result document.
json kd_comparison(const json& body, const MachineInfo& machine, const std::string& results_dir,
                   const std::string& data_dir) {
  RunConfig base = config_from(body);
  base.variant = "tower32";
  base.alloc = "arena";
  base.op = "locate";
  auto dists = body.value("dists", std::vector<std::string>{base.dist});
  auto modes = body.value("query_modes", std::vector<std::string>{base.query_mode});
  // A data set of the user's (an upload or a preset) instead of generated distributions.
  if (apply_dataset(body, base, data_dir)) dists = {"csv"};
  if (dists.empty() || modes.empty() || dists.size() * modes.size() > 8)
    throw BadRequest("ask for 1 to 8 combinations of distribution and query mode");
  json runs = json::array();
  for (const auto& dist : dists)
    for (const auto& mode : modes) {
      RunConfig cfg = config_from({{"dist", dist}, {"query_mode", mode}}, base);
      runs.push_back({{"config", to_json(cfg)}, {"kd", kd_run(cfg)}});
    }
  json doc = make_result(machine, body.value("label", ""), std::move(runs));
  if (body.value("save", false) && !results_dir.empty()) doc["file"] = save_result(doc, results_dir);
  return doc;
}

// A grid of fresh experiments, optionally with hardware counters, the miss breakdown, and the locate cost after
// updates (the last one is attached to the runs whose operation is locate).
json sweep(const json& body, const MachineInfo& machine, const std::string& results_dir,
           const std::string& data_dir) {
  RunConfig base = config_from(body);
  auto ns = body.value("ns", std::vector<std::size_t>{1000, 10000, 100000});
  auto dists = body.value("dists", std::vector<std::string>{base.dist});
  auto allocs = body.value("allocs", std::vector<std::string>{base.alloc});
  auto variants = body.value("variants", std::vector<std::string>{base.variant});
  auto ops = body.value("ops", std::vector<std::string>{base.op});
  if (apply_dataset(body, base, data_dir, ns)) dists = {"csv"};
  auto blocks = body.value("Bs", std::vector<std::uint64_t>{64});
  auto sizes = body.value("Ms", std::vector<std::uint64_t>{32768});
  bool hardware = body.value("hardware", false);
  bool breakdown = body.value("breakdown", false);
  auto churn = body.value("churn", std::vector<double>{});
  // The kd-tree comparison, attached to the tower32 runs on arena memory whose operation is locate (or the first
  // operation, when locate is not among them), so each size and distribution is compared once.
  bool kd = body.value("kd", false);
  const std::string kd_op =
      std::find(ops.begin(), ops.end(), "locate") != ops.end() ? "locate" : (ops.empty() ? "" : ops.front());
  if (ns.size() * dists.size() * allocs.size() * variants.size() * ops.size() > 200)
    throw BadRequest("too many runs in one sweep");
  if (!churn.empty() && std::find(ops.begin(), ops.end(), "locate") == ops.end())
    throw BadRequest("the updates measurement is of locate: include locate among the operations");
  if (base.dim == 3 && (hardware || kd || !churn.empty()))
    throw BadRequest("3D sweeps are simulated (and breakdown) only: no hardware, kd or churn");
  auto models = default_models(machine, blocks, sizes);

  json runs = json::array();
  for (const auto& dist : dists)
    for (const auto& alloc : allocs)
      for (const auto& variant : variants)
        for (const auto& op : ops)
          for (std::size_t n : ns) {
            json overrides = {{"n", n}, {"dist", dist}, {"alloc", alloc}, {"variant", variant}, {"op", op}};
            RunConfig cfg = config_from(overrides, base);
            json run = {{"config", to_json(cfg)}, {"sim", run_simulated(cfg, models)}};
            if (hardware) run["hw"] = run_hardware(cfg, body.value("repeats", 3), -1);
            if (breakdown) run["breakdown"] = run_breakdown(cfg, models[0]);
            if (kd && variant == "tower32" && alloc == "arena" && op == kd_op) run["kd"] = kd_run(cfg);
            if (!churn.empty() && op == "locate") {
              try {
                run["churn"] = run_churn(cfg, models, churn);
              } catch (const std::invalid_argument& e) {
                throw BadRequest(e.what());
              }
            }
            runs.push_back(std::move(run));
          }
  json doc = make_result(machine, body.value("label", ""), std::move(runs));
  if (body.value("save", false) && !results_dir.empty()) doc["file"] = save_result(doc, results_dir);
  return doc;
}

}  // namespace

int main(int argc, char** argv) {
  std::map<std::string, std::string> opt{{"host", "127.0.0.1"},  {"port", "8080"}, {"static", "frontend/dist"},
                                         {"results", "results"}, {"data", "data"}, {"max-mem-gb", "6"}};
  for (int i = 1; i + 1 < argc; i += 2) {
    std::string a = argv[i];
    if (a.rfind("--", 0) != 0 || !opt.count(a.substr(2))) {
      std::fprintf(
          stderr,
          "usage: sqt_server [--host H] [--port P] [--static DIR] [--results DIR] [--data DIR] [--max-mem-gb N]\n");
      return 2;
    }
    opt[a.substr(2)] = argv[i + 1];
  }

  // Cap the address space, so that a request that needs too much memory fails with std::bad_alloc (answered below as
  // an error) instead of the kernel killing the whole server. 0 means no cap. A traced sweep over big boxes, a large
  // session tree or a deep PCL octree can each need many GB.
  if (const double gb = std::stod(opt["max-mem-gb"]); gb > 0) {
    const rlim_t bytes = static_cast<rlim_t>(gb * 1024.0 * 1024.0 * 1024.0);
    const rlimit lim{bytes, bytes};
    if (setrlimit(RLIMIT_AS, &lim) != 0) std::fprintf(stderr, "warning: could not cap memory at %g GB\n", gb);
  }

  const MachineInfo machine = detect_machine();
  Session session;
  std::mutex mu;  // one request at a time touches the session or runs an experiment
  httplib::Server srv;

  // Wraps a handler: locks, parses the JSON body, maps errors to HTTP codes.
  auto api = [&](auto fn) {
    return [&, fn](const httplib::Request& req, httplib::Response& res) {
      std::lock_guard<std::mutex> lock(mu);
      try {
        json body = req.body.empty() ? json::object() : json::parse(req.body);
        res.set_content(fn(body, req).dump(), "application/json");
      } catch (const BadRequest& e) {
        res.status = 400;
        res.set_content(json{{"error", e.what()}}.dump(), "application/json");
      } catch (const json::exception& e) {
        res.status = 400;
        res.set_content(json{{"error", std::string("bad JSON: ") + e.what()}}.dump(), "application/json");
      } catch (const std::bad_alloc&) {
        res.status = 507;
        res.set_content(json{{"error",
                              "out of memory: this request needs more than the server's memory cap (start the "
                              "server with --max-mem-gb N to change it). Try fewer points or a smaller query."}}
                            .dump(),
                        "application/json");
      } catch (const std::exception& e) {
        res.status = 500;
        res.set_content(json{{"error", e.what()}}.dump(), "application/json");
      }
    };
  };
  auto need_tree = [&] {
    if (std::holds_alternative<std::monostate>(session.tree)) throw BadRequest("no tree yet: POST /api/build first");
  };

  srv.Get("/api/machine", api([&](const json&, const httplib::Request&) {
            json j = to_json(machine);
            j["distributions"] = distribution_names();
            j["allocators"] = {"malloc", "arena", "scatter"};
            j["variants"] = variant_names();
            j["operations"] = {"locate", "insert", "erase", "range", "range_ball", "range_critical", "nn"};
            j["max_events"] = kMaxEvents;
            return j;
          }));
  srv.Post("/api/build", api([&](const json& b, const httplib::Request&) { return build_session(session, b); }));
  srv.Get("/api/tree", api([&](const json&, const httplib::Request&) {
            need_tree();
            return tree_json(session);
          }));
  srv.Post("/api/tree3", api([&](const json& b, const httplib::Request&) { return tree3_json(b); }));
  srv.Post("/api/op", api([&](const json& b, const httplib::Request&) {
             need_tree();
             return run_ops(session, b);
           }));
  srv.Post("/api/simulate", api([&](const json& b, const httplib::Request&) {
             need_tree();
             return simulate_session(session, b, machine);
           }));
  srv.Post("/api/sweep",
           api([&](const json& b, const httplib::Request&) { return sweep(b, machine, opt["results"], opt["data"]); }));
  srv.Post("/api/kd", api([&](const json& b, const httplib::Request&) {
             return kd_comparison(b, machine, opt["results"], opt["data"]);
           }));

  // The user's point files (uploads) and the presets in the data directory. The upload is the raw file, not JSON.
  srv.set_payload_max_length(kMaxUploadBytes);
  srv.Get("/api/datasets", api([&](const json&, const httplib::Request&) {
            json list = json::array();
            for (const auto& d : list_datasets(opt["data"])) list.push_back(dataset_json(d));
            return json{{"datasets", list}};
          }));
  srv.Post("/api/datasets", [&](const httplib::Request& req, httplib::Response& res) {
    std::lock_guard<std::mutex> lock(mu);
    auto fail = [&](int status, const std::string& msg) {
      res.status = status;
      res.set_content(json{{"error", msg}}.dump(), "application/json");
    };
    try {
      std::istringstream in(req.body);
      res.set_content(dataset_json(store_upload(opt["data"], req.get_param_value("name"), in)).dump(),
                      "application/json");
    } catch (const std::invalid_argument& e) {  // DatasetError
      fail(400, e.what());
    } catch (const std::bad_alloc&) {
      fail(507, "out of memory while reading the file (the server's memory cap; --max-mem-gb changes it)");
    } catch (const std::exception& e) {
      fail(500, e.what());
    }
  });

  // Saved result files, from this or any other machine.
  srv.Get("/api/results", api([&](const json&, const httplib::Request&) {
            json files = json::array();
            std::error_code ec;
            for (const auto& e : std::filesystem::directory_iterator(opt["results"], ec))
              if (e.path().extension() == ".json") files.push_back(e.path().filename().string());
            std::sort(files.begin(), files.end());
            return json{{"files", files}};
          }));
  srv.Get(R"(/api/results/([A-Za-z0-9_.\-]+\.json))", api([&](const json&, const httplib::Request& req) {
            std::string name = req.matches[1];
            if (name.find("..") != std::string::npos) throw BadRequest("bad file name");
            std::ifstream in(opt["results"] + "/" + name);
            if (!in) throw BadRequest("no such result file");
            std::stringstream ss;
            ss << in.rdbuf();
            return json::parse(ss.str());
          }));

  if (std::filesystem::is_directory(opt["static"])) srv.set_mount_point("/", opt["static"]);

  std::printf("machine: %s (%s)\n", machine.cpu.c_str(), machine.host.c_str());
  for (const auto& c : machine.caches)
    std::printf("  %s %llu KiB, %u-way, %llu-byte lines\n", c.name.c_str(),
                static_cast<unsigned long long>(c.size >> 10), c.assoc, static_cast<unsigned long long>(c.block));
  std::printf("listening on http://%s:%s\n", opt["host"].c_str(), opt["port"].c_str());
  std::fflush(stdout);
  if (!srv.listen(opt["host"], std::stoi(opt["port"]))) {
    std::fprintf(stderr, "could not listen on %s:%s\n", opt["host"].c_str(), opt["port"].c_str());
    return 1;
  }
  return 0;
}
