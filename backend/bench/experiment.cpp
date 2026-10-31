#include "experiment.hpp"

#include <sched.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <ctime>
#include <filesystem>
#include <fstream>

#include "perf_counters.hpp"

namespace sqt {

using nlohmann::json;

namespace {

constexpr int D = 2;

double median(std::vector<double> v) {
  if (v.empty()) return 0;
  std::sort(v.begin(), v.end());
  return v.size() % 2 ? v[v.size() / 2] : 0.5 * (v[v.size() / 2 - 1] + v[v.size() / 2]);
}

template <class Tracer>
std::unique_ptr<SkipQuadtree<D, Tracer>> build(const RunConfig& cfg, const std::vector<Point<D>>& pts,
                                               NodeAllocator& alloc, Tracer& tracer) {
  auto tree = std::make_unique<SkipQuadtree<D, Tracer>>(alloc, tracer, cfg.seed);
  for (const auto& p : pts) tree->insert(p);
  return tree;
}

}  // namespace

std::string validate(const RunConfig& cfg) {
  const auto& dists = distribution_names();
  if (cfg.dist != "csv" && std::find(dists.begin(), dists.end(), cfg.dist) == dists.end())
    return "unknown distribution: " + cfg.dist;
  if (cfg.dist == "csv" && cfg.csv.empty()) return "dist csv needs a file";
  if (!(cfg.warmup_frac >= 0 && cfg.warmup_frac < 1)) return "warmup_frac must be at least 0 and below 1";
  if (cfg.alloc != "malloc" && cfg.alloc != "arena" && cfg.alloc != "scatter") return "unknown allocator: " + cfg.alloc;
  for (const char* op : {"locate", "insert", "erase", "range", "nn"})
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
  return {{"n", cfg.n},
          {"dist", cfg.dist},
          {"alloc", cfg.alloc},
          {"op", cfg.op},
          {"query_mode", cfg.query_mode},
          {"queries", cfg.queries},
          {"sim_queries", cfg.sim_queries},
          {"warmup_frac", cfg.warmup_frac},
          {"seed", cfg.seed},
          {"eps", cfg.eps},
          {"range_frac", cfg.range_frac}};
}

json run_simulated(const RunConfig& cfg, const std::vector<CacheModel>& models) {
  using Tree = SkipQuadtree<D, RecordingTracer>;
  auto pts = make_points<D>(cfg);
  auto alloc = make_allocator(cfg.alloc, sizeof(Tree::Node), 4 * pts.size() + 4 * cfg.sim_queries, cfg.seed);
  RecordingTracer tracer;
  tracer.enabled = false;
  auto tree = build(cfg, pts, *alloc, tracer);
  json stats = tree_stats(*tree);

  auto operands = make_operands<D>(cfg, pts, cfg.sim_queries);
  tracer.enabled = true;
  for (const auto& p : operands) run_one(*tree, cfg, p);
  tracer.enabled = false;

  std::size_t ops = tracer.ops.size();
  // The small term keeps a product like 0.29 * 100 = 28.999... from rounding down to 28.
  std::size_t warm_ops = static_cast<std::size_t>(std::floor(static_cast<double>(ops) * cfg.warmup_frac + 1e-9));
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

json run_hardware(const RunConfig& cfg, int repeats, int pin_cpu) {
  using Tree = SkipQuadtree<D, NullTracer>;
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
    auto alloc = make_allocator(cfg.alloc, sizeof(Tree::Node), 4 * pts.size() + 4 * operands.size(), cfg.seed);
    NullTracer tracer;
    auto tree = build(cfg, pts, *alloc, tracer);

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
