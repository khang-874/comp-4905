// detect_machine(): host, kernel, CPU model, transparent-huge-page mode and the data/unified cache levels, read from
// /proc and sysfs. Called by bench/experiment.cpp and the server to label result files and to configure the simulator.

#include "machine.hpp"

#include <sys/utsname.h>
#include <unistd.h>

#include <algorithm>
#include <fstream>
#include <thread>

namespace sqt {

namespace {

std::string read_line(const std::string& path) {
  std::ifstream in(path);
  std::string s;
  std::getline(in, s);
  return s;
}

// "48K", "1024K", "4M"
std::uint64_t parse_size(const std::string& s) {
  if (s.empty()) return 0;
  std::uint64_t v = std::strtoull(s.c_str(), nullptr, 10);
  switch (s.back()) {
    case 'K':
      return v << 10;
    case 'M':
      return v << 20;
    case 'G':
      return v << 30;
    default:
      return v;
  }
}

}  // namespace

MachineInfo detect_machine() {
  MachineInfo m;
  char host[256] = {};
  if (gethostname(host, sizeof(host) - 1) == 0) m.host = host;
  utsname u{};
  if (uname(&u) == 0) m.kernel = std::string(u.sysname) + " " + u.release + " " + u.machine;
  m.cores = static_cast<int>(std::thread::hardware_concurrency());
#if defined(__clang__)
  m.compiler = std::string("clang ") + __clang_version__;
#elif defined(__GNUC__)
  m.compiler = std::string("gcc ") + __VERSION__;
#endif

  std::ifstream cpuinfo("/proc/cpuinfo");
  for (std::string line; std::getline(cpuinfo, line);) {
    if (line.rfind("model name", 0) == 0) {
      auto colon = line.find(':');
      if (colon != std::string::npos) m.cpu = line.substr(line.find_first_not_of(" \t", colon + 1));
      break;
    }
  }

  // "always [madvise] never" -> "madvise"
  std::string thp = read_line("/sys/kernel/mm/transparent_hugepage/enabled");
  auto open = thp.find('['), close = thp.find(']');
  if (open != std::string::npos && close != std::string::npos) m.thp = thp.substr(open + 1, close - open - 1);

  // Cache levels of cpu0, index0..index15 in sysfs; instruction caches are skipped. A missing index ends the list.
  for (int i = 0; i < 16; ++i) {
    std::string dir = "/sys/devices/system/cpu/cpu0/cache/index" + std::to_string(i) + "/";
    std::string type = read_line(dir + "type");
    if (type.empty()) break;
    if (type == "Instruction") continue;
    CacheLevelConfig c;
    c.name = "L" + read_line(dir + "level");
    c.size = parse_size(read_line(dir + "size"));
    c.block = std::strtoull(read_line(dir + "coherency_line_size").c_str(), nullptr, 10);
    c.assoc = static_cast<std::uint32_t>(std::strtoul(read_line(dir + "ways_of_associativity").c_str(), nullptr, 10));
    if (c.size && c.block) m.caches.push_back(c);
  }
  std::sort(m.caches.begin(), m.caches.end(),
            [](const CacheLevelConfig& a, const CacheLevelConfig& b) { return a.name < b.name; });
  m.caches_detected = !m.caches.empty();
  // Fallback when sysfs says nothing: typical desktop sizes (caches_detected stays false so results say so).
  if (!m.caches_detected) m.caches = {{"L1", 64, 32 << 10, 8}, {"L2", 64, 256 << 10, 8}, {"L3", 64, 8 << 20, 16}};
  return m;
}

}  // namespace sqt
