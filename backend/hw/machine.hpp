#pragma once
// Describes the machine the program is running on, read from Linux sysfs, so
// nothing about a particular CPU is hard-coded.

#include <string>
#include <vector>

#include "cache_sim.hpp"

namespace sqt {

struct MachineInfo {
  std::string host, cpu, kernel, compiler;
  int cores = 0;
  // Transparent huge page mode, e.g. "always", "madvise", "never"; affects TLB misses.
  std::string thp;
  // Data and unified caches of cpu0, closest first. Sizes are per instance.
  std::vector<CacheLevelConfig> caches;
  // False when sysfs was unreadable and `caches` is a generic fallback.
  bool caches_detected = false;
};

MachineInfo detect_machine();

}  // namespace sqt
