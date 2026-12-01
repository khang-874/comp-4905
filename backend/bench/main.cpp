// Command-line sweeps. Writes one result file per invocation.
//
//   sqt_bench --n 10000,100000 --dist uniform,clustered --op locate --mode both
//
// Every combination of n, dist, alloc and op is one run. See --help.

#include <charconv>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

#include "experiment.hpp"

using namespace sqt;

static std::vector<std::string> split(const std::string& s) {
  std::vector<std::string> out;
  std::stringstream ss(s);
  for (std::string item; std::getline(ss, item, ',');)
    if (!item.empty()) out.push_back(item);
  return out;
}

// Reports a bad option value and exits; the server answers the same mistakes with HTTP 400.
[[noreturn]] static void bad_value(const std::string& name, const std::string& value) {
  std::fprintf(stderr, "--%s: not a valid value: '%s'\n", name.c_str(), value.c_str());
  std::exit(2);
}

// The whole string must be a number of type T (no trailing text, no '-' for unsigned types).
template <class T>
static T parse_num(const std::string& name, const std::string& s) {
  T v{};
  const char* end = s.data() + s.size();
  auto [ptr, ec] = std::from_chars(s.data(), end, v);
  if (ec != std::errc() || ptr != end) bad_value(name, s);
  return v;
}

// Accepts 64, 32K, 4M, 1G.
static std::uint64_t parse_bytes(const std::string& name, const std::string& s) {
  std::string digits = s;
  double unit = 1;
  if (!digits.empty()) {
    switch (digits.back()) {
      case 'k':
      case 'K':
        unit = 1024;
        break;
      case 'm':
      case 'M':
        unit = 1024.0 * 1024;
        break;
      case 'g':
      case 'G':
        unit = 1024.0 * 1024 * 1024;
        break;
    }
    if (unit != 1) digits.pop_back();
  }
  double v = parse_num<double>(name, digits);
  if (!(v >= 0)) bad_value(name, s);
  return static_cast<std::uint64_t>(v * unit);
}

static void usage() {
  std::puts(
      "sqt_bench [options]\n"
      "  --n LIST          point counts                      (default 10000,100000)\n"
      "  --dist LIST       uniform,clustered,diagonal,nested,gaussian,exponential,grid,ring,zipf (default uniform)\n"
      "  --csv FILE        use points from FILE instead of a distribution\n"
      "  --alloc LIST      malloc,arena,scatter              (default malloc)\n"
      "  --dim 2|3         point dimension; 3 only in --mode sim, breakdown and kd (default 2; a csv file must have "
      "that many columns)\n"
      "  --variant LIST    baseline,compact,compact32,tower32,tombstone32 (default baseline; others need --alloc "
      "arena)\n"
      "  --op LIST         locate,insert,erase,range,range_ball,range_critical,nn (default locate)\n"
      "  --query-mode M    uniform | data                    (default uniform)\n"
      "  --mode M          sim | hw | both | breakdown | layout | churn | relayout | amortize | build | kd | walk | "
      "profile | "
      "mixed | app "
      "(default "
      "both)\n"
      "  --period LIST     for --mode amortize: relayout every X*n updates; 0 = once, off = never (default "
      "0,0.25,0.5,1,2,4,off)\n"
      "  --churn LIST      update fractions for --mode churn (default 0,0.1,0.25,0.5,1,2)\n"
      "  --layout LIST     orders for --mode layout          (default built,bfs,dfs,veb,tower-dfs,tower-veb)\n"
      "  --node-size LIST  N or LEAF/NODE bytes, for layout  (default 64)\n"
      "  --queries N       operations per hardware run       (default 200000)\n"
      "  --sim-queries N   operations per simulated run      (default 20000)\n"
      "  --warmup-frac X   share of them that only warms up  (default 0.2)\n"
      "  --repeats N       hardware repetitions, median kept (default 5)\n"
      "  --pin CPU         pin hardware runs to CPU, -1 off  (default 0)\n"
      "  --B LIST          ideal-cache block sizes           (default 64,4K)\n"
      "  --M LIST          ideal-cache sizes                 (default 32K,1M)\n"
      "  --eps X           approximation factor              (default 0.1)\n"
      "  --range-frac X    range query side / domain side    (default 0.01)\n"
      "  --kd-leaf N       nanoflann leaf size in --mode kd  (default 10)\n"
      "  --pcl on|off      also run PCL's octree in --mode kd  (default on)\n"
      "  --pcl-depth N     levels of the PCL octree, 0 = about --kd-leaf points per leaf  (default 0)\n"
      "  --overlay on|off  tower32 sorted arrays + update overlay in --mode kd and mixed  (default on)\n"
      "  --shortcut on|off whole-cell shortcut of tower32 in --mode kd, walk, mixed (default on)\n"
      "  --tomb-dead LIST  tombstone32: rebuild when this fraction of the leaves is dead, or 'never' (default 0.5);\n"
      "                    with --mode kd and mixed, --variant tombstone32 adds rows for each value\n"
      "  --seed N                                            (default 1)\n"
      "  --label TEXT      stored in the result file\n"
      "  --out DIR         result directory, '' to skip      (default results)\n");
}

// Prints a run_breakdown result: per operation, the events and the share that missed each cache level.
static void print_breakdown(const nlohmann::json& b) {
  if (b.value("ops", 0) == 0) {
    std::printf("  no operations to count\n");
    return;
  }
  const auto& names = b["cache_levels"];
  auto header = [&](const char* first) {
    std::printf("  %-14s %7s", first, "events");
    for (const auto& nm : names) std::printf(" %7s", (nm.get<std::string>() + " miss").c_str());
    std::printf("\n");
  };
  auto row = [&](const std::string& label, const nlohmann::json& r) {
    std::printf("  %-14s %7.2f", label.c_str(), r["events"].get<double>());
    for (const auto& m : r["misses"]) std::printf(" %7.2f", m.get<double>());
    std::printf("\n");
  };
  std::printf(
      "  %zu skip levels, %zu nodes (internal %zu bytes, leaf %zu bytes); %.0f counted operations; per operation:\n",
      b["skip_levels"].get<std::size_t>(), b["nodes"].get<std::size_t>(), b["node_bytes"].get<std::size_t>(),
      b.value("leaf_bytes", b["node_bytes"].get<std::size_t>()), b["ops"].get<double>());
  header("");
  row("total", b["total"]);
  std::printf("  by skip level (0 = all points):\n");
  for (const auto& r : b["by_skip_level"]) row("level " + std::to_string(r["level"].get<int>()), r);
  std::printf("  by node kind:\n");
  row("internal", b["by_kind"]["internal"]);
  row("leaf", b["by_kind"]["leaf"]);
  std::printf("  by bytes touched per access:\n");
  for (const auto& r : b["by_bytes"]) row(std::to_string(r["bytes"].get<int>()) + " bytes", r);
  std::printf("  distinct nodes %.2f, distinct blocks %.2f per operation\n", b["distinct_nodes"].get<double>(),
              b["distinct_blocks"].get<double>());
}

// Prints a run_layouts result: one row per layout, the misses per operation of every model.
static void print_layouts(const nlohmann::json& r) {
  if (r.value("ops", 0) == 0 || !r.contains("layouts")) {
    std::printf("  no operations to count\n");
    return;
  }
  for (const auto& l : r["layouts"]) {
    std::printf("\n  %-10s %3u/%-3u bytes %10.2f MB  blocks/op %6.2f", l["order"].get<std::string>().c_str(),
                l["leaf_bytes"].get<unsigned>(), l["node_bytes"].get<unsigned>(), l["bytes"].get<double>() / 1e6,
                l["distinct_blocks"].get<double>());
    for (const auto& m : l["models"]) {
      std::printf("\n      %-14s", m["name"].get<std::string>().c_str());
      for (std::size_t i = 0; i < m["levels"].size(); ++i)
        std::printf(" %s=%.2f", m["levels"][i]["name"].get<std::string>().c_str(), m["miss_per_op"][i].get<double>());
    }
  }
}

// Prints a run_churn result: the first model's misses per locate after each batch of updates.
static void print_churn(const nlohmann::json& r) {
  if (!r.contains("points") || r["points"].empty() || r["points"][0].value("ops", 0) == 0) {
    std::printf("  no operations to count\n");
    return;
  }
  for (const auto& pt : r["points"]) {
    if (pt["models"].empty()) continue;
    const auto& m = pt["models"][0];
    std::printf("\n  %-9s %8zu updates", pt.value("relayout", false) ? "relayout" : "",
                pt["updates"].get<std::size_t>());
    for (std::size_t i = 0; i < m["levels"].size(); ++i)
      std::printf(" %s=%.2f", m["levels"][i]["name"].get<std::string>().c_str(), m["miss_per_op"][i].get<double>());
    if (pt.contains("relayout_ms")) std::printf("  (relayout took %.0f ms)", pt["relayout_ms"].get<double>());
  }
}

// Prints a run_relayout result: per case, time and counters per node.
static void print_relayout(const nlohmann::json& r) {
  for (const char* c : {"fresh", "again", "churned"}) {
    const auto& x = r[c];
    std::printf("\n  %-8s %9.0f nodes %8.1f ms %6.0f ns/node", c, x["nodes"].get<double>(), x["ms"].get<double>(),
                x["ns_per_node"].get<double>());
    for (const char* k : {"L1d-load-misses", "LLC-load-misses", "dTLB-load-misses"}) {
      const auto& v = x["counters"].value(k, nlohmann::json());
      if (v.is_null())
        std::printf(" %s=n/a", k);
      else
        std::printf(" %s=%.2f", k, v["per_node"].get<double>());
    }
  }
}

int main(int argc, char** argv) {
  std::map<std::string, std::string> opt{{"n", "10000,100000"},
                                         {"dist", "uniform"},
                                         {"csv", ""},
                                         {"alloc", "malloc"},
                                         {"variant", "baseline"},
                                         {"dim", "2"},
                                         {"op", "locate"},
                                         {"query-mode", "uniform"},
                                         {"mode", "both"},
                                         {"layout", "built,bfs,dfs,veb,tower-dfs,tower-veb"},
                                         {"node-size", "64"},
                                         {"churn", "0,0.1,0.25,0.5,1,2"},
                                         {"period", "0,0.25,0.5,1,2,4,off"},
                                         {"queries", "200000"},
                                         {"sim-queries", "20000"},
                                         {"warmup-frac", "0.2"},
                                         {"repeats", "5"},
                                         {"pin", "0"},
                                         {"B", "64,4K"},
                                         {"M", "32K,1M"},
                                         {"eps", "0.1"},
                                         {"range-frac", "0.01"},
                                         {"kd-leaf", "10"},
                                         {"pcl", "on"},
                                         {"pcl-depth", "0"},
                                         {"overlay", "on"},
                                         {"shortcut", "on"},
                                         {"tomb-dead", "0.5"},
                                         {"seed", "1"},
                                         {"label", ""},
                                         {"out", "results"}};
  for (int i = 1; i < argc; ++i) {
    std::string a = argv[i];
    if (a == "--help" || a == "-h") {
      usage();
      return 0;
    }
    if (a.rfind("--", 0) != 0 || !opt.count(a.substr(2)) || i + 1 >= argc) {
      std::fprintf(stderr, "bad argument: %s\n", a.c_str());
      usage();
      return 2;
    }
    opt[a.substr(2)] = argv[++i];
  }

  MachineInfo machine = detect_machine();
  std::vector<std::uint64_t> blocks, sizes;
  for (const auto& s : split(opt["B"])) blocks.push_back(parse_bytes("B", s));
  for (const auto& s : split(opt["M"])) sizes.push_back(parse_bytes("M", s));
  std::vector<std::size_t> ns;
  for (const auto& s : split(opt["n"])) ns.push_back(parse_num<std::size_t>("n", s));
  // Parsed once, before any run starts, so a typo fails at once and not halfway through a sweep.
  const auto queries = parse_num<std::size_t>("queries", opt["queries"]);
  const auto sim_queries = parse_num<std::size_t>("sim-queries", opt["sim-queries"]);
  const auto warmup_frac = parse_num<double>("warmup-frac", opt["warmup-frac"]);
  const auto seed = parse_num<std::uint64_t>("seed", opt["seed"]);
  const auto eps = parse_num<double>("eps", opt["eps"]);
  const auto range_frac = parse_num<double>("range-frac", opt["range-frac"]);
  const auto kd_leaf = parse_num<std::size_t>("kd-leaf", opt["kd-leaf"]);
  if (opt["pcl"] != "on" && opt["pcl"] != "off") {
    std::fprintf(stderr, "--pcl must be on or off\n");
    return 2;
  }
  const auto pcl_depth = parse_num<int>("pcl-depth", opt["pcl-depth"]);
  if (pcl_depth < 0 || pcl_depth > 23) bad_value("pcl-depth", std::to_string(pcl_depth));
  if (opt["overlay"] != "on" && opt["overlay"] != "off") {
    std::fprintf(stderr, "--overlay must be on or off\n");
    return 2;
  }
  const bool overlay = opt["overlay"] == "on";
  if (opt["shortcut"] != "on" && opt["shortcut"] != "off") bad_value("shortcut", opt["shortcut"]);
  const bool shortcut = opt["shortcut"] == "on";
  std::vector<double> tomb_dead;
  for (const auto& s : split(opt["tomb-dead"]))
    tomb_dead.push_back(s == "never" ? -1.0 : parse_num<double>("tomb-dead", s));
  const auto repeats = parse_num<int>("repeats", opt["repeats"]);
  const auto pin = parse_num<int>("pin", opt["pin"]);
  auto models = default_models(machine, blocks, sizes);
  const std::string& mode = opt["mode"];
  if (mode != "sim" && mode != "hw" && mode != "both" && mode != "breakdown" && mode != "layout" && mode != "churn" &&
      mode != "relayout" && mode != "amortize" && mode != "build" && mode != "kd" && mode != "walk" &&
      mode != "profile" && mode != "mixed" && mode != "app")
    bad_value("mode", mode);
  const int dim = parse_num<int>("dim", opt["dim"]);
  if (dim != 2 && dim != 3) bad_value("dim", opt["dim"]);
  if (dim == 3 && mode != "sim" && mode != "breakdown" && mode != "kd")
    bad_value("dim", "3 (only --mode sim, breakdown and kd are wired for 3D)");
  bool do_sim = mode == "sim" || mode == "both", do_hw = mode == "hw" || mode == "both";
  bool do_breakdown = mode == "breakdown", do_layout = mode == "layout", do_churn = mode == "churn",
       do_relayout = mode == "relayout", do_amortize = mode == "amortize", do_build = mode == "build",
       do_kd = mode == "kd", do_walk = mode == "walk", do_profile = mode == "profile", do_mixed = mode == "mixed",
       do_app = mode == "app";
  std::vector<std::pair<double, bool>> periods;  // (period, rebuild with bulk_build instead of relayout)
  if (do_amortize)
    for (auto x : split(opt["period"])) {
      const bool bulk = !x.empty() && x.back() == 'b';
      if (bulk) x.pop_back();
      periods.push_back({x == "off" ? -1.0 : parse_num<double>("period", x), bulk});
    }
  std::vector<double> churn_fractions;
  if (do_churn)
    for (const auto& f : split(opt["churn"])) churn_fractions.push_back(parse_num<double>("churn", f));
  std::vector<LayoutSpec> specs;
  if (do_layout) {
    for (const auto& size : split(opt["node-size"])) {
      std::size_t slash = size.find('/');
      auto leaf = static_cast<std::uint32_t>(parse_bytes("node-size", size.substr(0, slash)));
      auto node = slash == std::string::npos
                      ? leaf
                      : static_cast<std::uint32_t>(parse_bytes("node-size", size.substr(slash + 1)));
      for (const auto& order : split(opt["layout"])) specs.push_back({order, leaf, node});
    }
  }
  auto dists = opt["csv"].empty() ? split(opt["dist"]) : std::vector<std::string>{"csv"};

  nlohmann::json runs = nlohmann::json::array();
  for (const auto& dist : dists)
    for (const auto& alloc : split(opt["alloc"]))
      for (const auto& variant : split(opt["variant"]))
        for (const auto& op : split(opt["op"]))
          for (std::size_t n : ns) {
            RunConfig cfg;
            cfg.dim = dim;
            cfg.n = n;
            cfg.dist = dist;
            cfg.csv = opt["csv"];
            cfg.alloc = alloc;
            cfg.variant = variant;
            cfg.op = op;
            cfg.query_mode = opt["query-mode"];
            cfg.queries = queries;
            cfg.sim_queries = sim_queries;
            cfg.warmup_frac = warmup_frac;
            cfg.seed = seed;
            cfg.eps = eps;
            cfg.range_frac = range_frac;
            cfg.kd_leaf = kd_leaf;
            cfg.pcl = opt["pcl"] == "on";
            cfg.pcl_depth = pcl_depth;
            cfg.overlay = overlay;
            cfg.shortcut = shortcut;
            cfg.tomb_dead = tomb_dead;
            if (std::string err = validate(cfg); !err.empty()) {
              std::fprintf(stderr, "%s\n", err.c_str());
              return 2;
            }
            nlohmann::json run = {{"config", to_json(cfg)}};
            std::printf("%-9s %-7s %-8s %-6s n=%-8zu", dist.c_str(), alloc.c_str(), variant.c_str(), op.c_str(), cfg.n);
            std::fflush(stdout);
            if (do_sim) {
              run["sim"] = run_simulated(cfg, models);
              const auto& m = run["sim"]["models"][0];
              std::printf("  sim miss/op");
              for (std::size_t i = 0; i < m["levels"].size(); ++i)
                std::printf(" %s=%.2f", m["levels"][i]["name"].get<std::string>().c_str(),
                            m["miss_per_op"][i].get<double>());
              std::fflush(stdout);
            }
            if (do_hw) {
              run["hw"] = run_hardware(cfg, repeats, pin);
              std::printf("  hw %.0f ns/op", run["hw"]["ns_per_op"].get<double>());
              for (const char* c : {"L1d-load-misses", "LLC-load-misses", "dTLB-load-misses"}) {
                const auto& v = run["hw"]["counters"][c];
                if (v.is_null())
                  std::printf(" %s=n/a", c);
                else
                  std::printf(" %s=%.2f", c, v["per_op"].get<double>());
              }
            }
            if (do_breakdown) {
              run["breakdown"] = run_breakdown(cfg, models[0]);
              std::printf("  %s model\n", models[0].name.c_str());
              print_breakdown(run["breakdown"]);
            }
            if (do_churn) {
              try {
                run["churn"] = run_churn(cfg, models, churn_fractions);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              std::printf("  %s model, locate misses per operation", models[0].name.c_str());
              print_churn(run["churn"]);
            }
            if (do_kd) {
              try {
                run["kd"] = run_kd(cfg, pin);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              for (const auto& r : run["kd"]["rows"]) {
                std::printf("\n  %-13s %-30s %-12s %-26s %10.0f ns", r["group"].get<std::string>().c_str(),
                            r["what"].get<std::string>().c_str(), r["structure"].get<std::string>().c_str(),
                            r["detail"].get<std::string>().c_str(), r["ns_per_op"].get<double>());
                if (r.contains("results_per_op")) std::printf("  results %9.1f", r["results_per_op"].get<double>());
                if (r.contains("mismatch")) std::printf("  mismatch %d/50", r["mismatch"].get<int>());
              }
            }
            if (do_walk) {
              try {
                run["walk"] = run_walk(cfg, pin);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              const auto num = [](const nlohmann::json& v) { return v.is_null() ? -1.0 : v.get<double>(); };
              for (const auto& r : run["walk"]["rows"])
                std::printf(
                    "\n  %-15s %-5s %9.1f results  %6.1f ns  %6.1f cycles  %5.1f instr  %5.2f branch misses per result",
                    r["what"].get<std::string>().c_str(), r["mode"].get<std::string>().c_str(),
                    r["results_per_op"].get<double>(), r["ns_per_result"].get<double>(), num(r["cycles_per_result"]),
                    num(r["instructions_per_result"]), num(r["branch_misses_per_result"]));
            }
            if (do_profile) {
              try {
                run["profile"] = run_profile(cfg, pin);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              const auto num = [](const nlohmann::json& v) { return v.is_null() ? -1.0 : v.get<double>(); };
              std::printf("\n  %zu skip levels; level-0 depth: mean %.2f, max %zu",
                          run["profile"]["skip_levels"].get<std::size_t>(),
                          run["profile"]["level0_mean_depth"].get<double>(),
                          run["profile"]["level0_max_depth"].get<std::size_t>());
              for (const auto& r : run["profile"]["rows"])
                std::printf(
                    "\n  %-7s %-4s %7.0f ns  %7.0f cycles  %7.0f instr  ipc %4.2f  %5.1f branch miss  %5.1f L1d  %5.1f "
                    "dTLB  "
                    "%5.1f LLC",
                    r["what"].get<std::string>().c_str(), r["structure"].get<std::string>().c_str(),
                    r["ns_per_op"].get<double>(), num(r["cycles"]), num(r["instructions"]), num(r["ipc"]),
                    num(r["branch-misses"]), num(r["L1d-load-misses"]), num(r["dTLB-load-misses"]),
                    num(r["LLC-load-misses"]));
            }
            if (do_mixed) {
              try {
                run["mixed"] = run_mixed(cfg, pin);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              for (const auto& r : run["mixed"]["rows"]) {
                char policy[40];
                if (r.contains("dead_threshold"))
                  std::snprintf(policy, sizeof(policy), "tombstone, dead > %s",
                                tomb_label(r["dead_threshold"].get<double>()).c_str());
                else
                  std::snprintf(policy, sizeof(policy), "rebuild every %6zu", r["rebuild_every"].get<std::size_t>());
                std::printf("\n  %-15s %5zu updates/query  %-26s  %9.1f results  %10.0f ns per round",
                            r["what"].get<std::string>().c_str(), r["updates_per_query"].get<std::size_t>(), policy,
                            r["results_per_query"].get<double>(), r["ns_per_round"].get<double>());
              }
            }
            if (do_app) {
              try {
                run["app"] = run_app(cfg, pin);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              for (const auto& r : run["app"]["rows"]) {
                std::printf("\n  %-17s %-50s %-4s %-28s %11.0f ns", r["group"].get<std::string>().c_str(),
                            r["what"].get<std::string>().c_str(), r["structure"].get<std::string>().c_str(),
                            r["detail"].get<std::string>().c_str(), r["ns_per_op"].get<double>());
                if (r.contains("results_per_op")) std::printf("  results %9.1f", r["results_per_op"].get<double>());
                if (r.contains("queries")) std::printf("  over %zu", r["queries"].get<std::size_t>());
                if (r.contains("mismatch")) std::printf("  mismatch %d", r["mismatch"].get<int>());
              }
            }
            if (do_build) {
              try {
                run["build"] = run_build(cfg, repeats, pin);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              const auto& b = run["build"];
              std::printf("\n  insert %9.1f ms + relayout %9.1f ms;  bulk_build %9.1f ms  (%.0f nodes)",
                          b["insert"]["ms"].get<double>(), b["relayout"]["ms"].get<double>(),
                          b["bulk"]["ms"].get<double>(), b["nodes"].get<double>());
            }
            if (do_amortize) {
              run["amortize"] = nlohmann::json::array();
              for (auto [period, bulk] : periods) {
                try {
                  run["amortize"].push_back(run_amortize(cfg, period, pin, bulk));
                } catch (const std::invalid_argument& e) {
                  std::fprintf(stderr, "\n%s\n", e.what());
                  return 2;
                }
                const auto& a = run["amortize"].back();
                std::printf(
                    "\n  period %-5s update %6.0f ns + relayout %6.0f ns per update; locate %6.0f ns",
                    (period < 0 ? std::string("off") : std::to_string(period).substr(0, 4) + (bulk ? "b" : "")).c_str(),
                    a["update_ns"].get<double>(), a["relayout_ns_per_update"].get<double>(),
                    a["locate"]["ns"].get<double>());
                if (a["locate"].contains("L1d-load-misses"))
                  std::printf(" L1=%.2f LLC=%.2f", a["locate"]["L1d-load-misses"].get<double>(),
                              a["locate"]["LLC-load-misses"].get<double>());
                std::printf("  longest relayout %.0f ms", a["max_pause_ms"].get<double>());
                std::fflush(stdout);
              }
            }
            if (do_relayout) {
              try {
                run["relayout"] = run_relayout(cfg, repeats, pin);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              print_relayout(run["relayout"]);
            }
            if (do_layout) {
              try {
                run["layout"] = run_layouts(cfg, models, specs);
              } catch (const std::invalid_argument& e) {
                std::fprintf(stderr, "\n%s\n", e.what());
                return 2;
              }
              std::printf("\n");
              print_layouts(run["layout"]);
            }
            std::printf("\n");
            runs.push_back(std::move(run));
          }

  auto doc = make_result(machine, opt["label"], std::move(runs));
  if (!opt["out"].empty()) std::printf("wrote %s\n", save_result(doc, opt["out"]).c_str());
  return 0;
}
