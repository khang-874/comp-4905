#pragma once
// Trace-driven cache simulator.
//
// Two uses:
//   - the ideal-cache model of cache-oblivious analysis: one fully associative
//     LRU cache of M bytes in blocks of B bytes (ideal_cache);
//   - a set-associative hierarchy such as the L1/L2/L3 of a real machine.

#include <cstdint>
#include <list>
#include <string>
#include <unordered_map>
#include <vector>

#include "sqt/tracer.hpp"

namespace sqt {

struct CacheLevelConfig {
  std::string name;
  std::uint64_t block;  // bytes per block (B)
  std::uint64_t size;   // total bytes (M)
  std::uint32_t assoc;  // ways; 0 means fully associative
};

class CacheLevel {
 public:
  explicit CacheLevel(const CacheLevelConfig& cfg);
  // Looks up the block holding addr, loads it on a miss. Returns true on a hit.
  bool access(std::uint64_t addr);
  std::uint64_t block() const { return block_; }

 private:
  std::uint64_t block_, sets_, ways_, clock_ = 0;
  // Small associativity: flat arrays, LRU by timestamp.
  std::vector<std::uint64_t> tags_, stamps_;
  // Large or full associativity: hash map plus recency list (front = newest).
  bool big_;
  std::list<std::uint64_t> lru_;
  std::unordered_map<std::uint64_t, std::list<std::uint64_t>::iterator> map_;
};

inline constexpr std::uint8_t kNotAnAccess = 255;

struct SimResult {
  // Per event: index of the first cache level that held the data, or
  // levels.size() if it came from memory. kNotAnAccess for Free events.
  std::vector<std::uint8_t> served;
  // misses[i]: blocks that missed cache level i. An event that spans two missing blocks adds 2.
  std::vector<std::uint64_t> misses;
  std::uint64_t accesses = 0;
};

// Replays the trace through the hierarchy (levels[0] is closest to the CPU).
// An event that spans several blocks counts every block that misses in misses[]; served[] keeps the worst
// outcome of the event. Only events with index >= count_from are added to misses and accesses, so a
// prefix of the trace can serve as warm-up.
SimResult simulate(const std::vector<Event>& events, const std::vector<CacheLevelConfig>& levels,
                   std::size_t count_from = 0);

std::vector<CacheLevelConfig> ideal_cache(std::uint64_t block, std::uint64_t size);

}  // namespace sqt
