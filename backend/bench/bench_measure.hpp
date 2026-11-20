#pragma once
// Timing and counters for one batch of queries, in the row format of the kd comparison (docs/api.md, "kd"). The same
// helpers sit in kd_compare.cpp's anonymous namespace; app_workload.cpp uses these so as not to touch that file.

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <nlohmann/json.hpp>
#include <string>
#include <vector>

#include "perf_counters.hpp"

namespace sqt::benchutil {

using Clock = std::chrono::steady_clock;

inline double median(std::vector<double> v) {
  std::sort(v.begin(), v.end());
  return v.empty() ? 0 : (v.size() % 2 ? v[v.size() / 2] : 0.5 * (v[v.size() / 2 - 1] + v[v.size() / 2]));
}
inline double since_ms(Clock::time_point t0) {
  return std::chrono::duration<double, std::milli>(Clock::now() - t0).count();
}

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

inline nlohmann::json row(const char* group, const std::string& what, const char* structure, const std::string& detail,
                          const Meas& m, std::size_t q) {
  using json = nlohmann::json;
  json r = {{"group", group},   {"what", what},      {"structure", structure},
            {"detail", detail}, {"ns_per_op", m.ns}, {"results_per_op", m.results},
            {"queries", q}};
  r["L1d-load-misses"] = m.l1 < 0 ? json(nullptr) : json(m.l1);  // n/a, never 0
  r["LLC-load-misses"] = m.llc < 0 ? json(nullptr) : json(m.llc);
  return r;
}

}  // namespace sqt::benchutil
