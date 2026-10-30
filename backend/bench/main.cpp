// Command-line sweeps. Writes one result file per invocation.
//
//   sqt_bench --n 10000,100000 --dist uniform,clustered --op locate --mode both
//
// Every combination of n, dist, alloc and op is one run. See --help.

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

// Accepts 64, 32K, 4M, 1G.
static std::uint64_t parse_bytes(const std::string& s) {
  char* end = nullptr;
  double v = std::strtod(s.c_str(), &end);
  switch (*end) {
    case 'k': case 'K': v *= 1024; break;
    case 'm': case 'M': v *= 1024 * 1024; break;
    case 'g': case 'G': v *= 1024.0 * 1024 * 1024; break;
  }
  return static_cast<std::uint64_t>(v);
}

static void usage() {
  std::puts(
      "sqt_bench [options]\n"
      "  --n LIST          point counts                      (default 10000,100000)\n"
      "  --dist LIST       uniform,clustered,diagonal,nested (default uniform)\n"
      "  --csv FILE        use points from FILE instead of a distribution\n"
      "  --alloc LIST      malloc,arena,scatter              (default malloc)\n"
      "  --op LIST         locate,insert,erase,range,nn      (default locate)\n"
      "  --query-mode M    uniform | data                    (default uniform)\n"
      "  --mode M          sim | hw | both                   (default both)\n"
      "  --queries N       operations per hardware run       (default 200000)\n"
      "  --sim-queries N   operations per simulated run      (default 20000)\n"
      "  --warmup-frac X   share of them that only warms up  (default 0.2)\n"
      "  --repeats N       hardware repetitions, median kept (default 5)\n"
      "  --pin CPU         pin hardware runs to CPU, -1 off  (default 0)\n"
      "  --B LIST          ideal-cache block sizes           (default 64,4K)\n"
      "  --M LIST          ideal-cache sizes                 (default 32K,1M)\n"
      "  --eps X           approximation factor              (default 0.1)\n"
      "  --range-frac X    range query side / domain side    (default 0.01)\n"
      "  --seed N                                            (default 1)\n"
      "  --label TEXT      stored in the result file\n"
      "  --out DIR         result directory, '' to skip      (default results)\n");
}

int main(int argc, char** argv) {
  std::map<std::string, std::string> opt{
      {"n", "10000,100000"}, {"dist", "uniform"}, {"csv", ""},          {"alloc", "malloc"},
      {"op", "locate"},      {"query-mode", "uniform"}, {"mode", "both"}, {"queries", "200000"},
      {"sim-queries", "20000"}, {"warmup-frac", "0.2"}, {"repeats", "5"}, {"pin", "0"},         {"B", "64,4K"},
      {"M", "32K,1M"},       {"eps", "0.1"},      {"range-frac", "0.01"}, {"seed", "1"},
      {"label", ""},         {"out", "results"}};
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
  for (const auto& s : split(opt["B"])) blocks.push_back(parse_bytes(s));
  for (const auto& s : split(opt["M"])) sizes.push_back(parse_bytes(s));
  auto models = default_models(machine, blocks, sizes);
  bool do_sim = opt["mode"] != "hw", do_hw = opt["mode"] != "sim";
  auto dists = opt["csv"].empty() ? split(opt["dist"]) : std::vector<std::string>{"csv"};

  nlohmann::json runs = nlohmann::json::array();
  for (const auto& dist : dists)
    for (const auto& alloc : split(opt["alloc"]))
      for (const auto& op : split(opt["op"]))
        for (const auto& ns : split(opt["n"])) {
          RunConfig cfg;
          cfg.n = std::stoull(ns);
          cfg.dist = dist;
          cfg.csv = opt["csv"];
          cfg.alloc = alloc;
          cfg.op = op;
          cfg.query_mode = opt["query-mode"];
          cfg.queries = std::stoull(opt["queries"]);
          cfg.sim_queries = std::stoull(opt["sim-queries"]);
          cfg.warmup_frac = std::stod(opt["warmup-frac"]);
          cfg.seed = std::stoull(opt["seed"]);
          cfg.eps = std::stod(opt["eps"]);
          cfg.range_frac = std::stod(opt["range-frac"]);
          if (std::string err = validate(cfg); !err.empty()) {
            std::fprintf(stderr, "%s\n", err.c_str());
            return 2;
          }
          nlohmann::json run = {{"config", to_json(cfg)}};
          std::printf("%-9s %-7s %-6s n=%-8zu", dist.c_str(), alloc.c_str(), op.c_str(), cfg.n);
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
            run["hw"] = run_hardware(cfg, std::stoi(opt["repeats"]), std::stoi(opt["pin"]));
            std::printf("  hw %.0f ns/op", run["hw"]["ns_per_op"].get<double>());
            for (const char* c : {"L1d-load-misses", "LLC-load-misses", "dTLB-load-misses"}) {
              const auto& v = run["hw"]["counters"][c];
              if (v.is_null())
                std::printf(" %s=n/a", c);
              else
                std::printf(" %s=%.2f", c, v["per_op"].get<double>());
            }
          }
          std::printf("\n");
          runs.push_back(std::move(run));
        }

  auto doc = make_result(machine, opt["label"], std::move(runs));
  if (!opt["out"].empty()) std::printf("wrote %s\n", save_result(doc, opt["out"]).c_str());
  return 0;
}
