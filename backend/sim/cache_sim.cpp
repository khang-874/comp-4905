#include "cache_sim.hpp"

#include <algorithm>
#include <limits>

namespace sqt {

namespace {
constexpr std::uint64_t kEmpty = std::numeric_limits<std::uint64_t>::max();
}

CacheLevel::CacheLevel(const CacheLevelConfig& cfg) : block_(std::max<std::uint64_t>(cfg.block, 1)) {
  std::uint64_t blocks = std::max<std::uint64_t>(cfg.size / block_, 1);
  ways_ = cfg.assoc ? std::min<std::uint64_t>(cfg.assoc, blocks) : blocks;
  sets_ = std::max<std::uint64_t>(blocks / ways_, 1);
  big_ = ways_ > 64;
  if (big_) {
    // Only fully associative caches use the map; treat large-way caches as such.
    sets_ = 1;
    ways_ = blocks;
    map_.reserve(ways_ * 2);
  } else {
    tags_.assign(sets_ * ways_, kEmpty);
    stamps_.assign(sets_ * ways_, 0);
  }
}

bool CacheLevel::access(std::uint64_t addr) {
  std::uint64_t b = addr / block_;
  if (big_) {
    auto it = map_.find(b);
    if (it != map_.end()) {
      lru_.splice(lru_.begin(), lru_, it->second);
      return true;
    }
    if (map_.size() >= ways_) {
      map_.erase(lru_.back());
      lru_.pop_back();
    }
    lru_.push_front(b);
    map_[b] = lru_.begin();
    return false;
  }
  std::uint64_t base = (b % sets_) * ways_;
  std::uint64_t victim = base;
  ++clock_;
  for (std::uint64_t i = base; i < base + ways_; ++i) {
    if (tags_[i] == b) {
      stamps_[i] = clock_;
      return true;
    }
    if (stamps_[i] < stamps_[victim]) victim = i;
  }
  tags_[victim] = b;
  stamps_[victim] = clock_;
  return false;
}

SimResult simulate(const std::vector<Event>& events, const std::vector<CacheLevelConfig>& levels,
                   std::size_t count_from) {
  std::vector<CacheLevel> caches(levels.begin(), levels.end());
  SimResult res;
  res.served.resize(events.size());
  res.misses.assign(levels.size(), 0);
  std::uint64_t step = std::numeric_limits<std::uint64_t>::max();
  for (const auto& c : caches) step = std::min(step, c.block());
  if (caches.empty()) step = 64;

  for (std::size_t e = 0; e < events.size(); ++e) {
    const Event& ev = events[e];
    if (ev.access == static_cast<std::uint8_t>(Access::Free)) {
      res.served[e] = kNotAnAccess;
      continue;
    }
    std::uint8_t worst = 0;
    std::uint64_t last = ev.addr + std::max<std::uint64_t>(ev.size, 1) - 1;
    for (std::uint64_t a = ev.addr / step * step; a <= last; a += step) {
      std::uint8_t lvl = 0;
      // A miss at one level is looked up, and loaded, at the next.
      while (lvl < caches.size() && !caches[lvl].access(a)) ++lvl;
      // Levels below the one that hit still see the block as recently used.
      worst = std::max(worst, lvl);
      // Every missing block is a block transfer, as on the hardware.
      if (e >= count_from) {
        for (std::uint8_t i = 0; i < lvl; ++i) ++res.misses[i];
      }
    }
    res.served[e] = worst;
    if (e >= count_from) ++res.accesses;
  }
  return res;
}

std::vector<CacheLevelConfig> ideal_cache(std::uint64_t block, std::uint64_t size) {
  return {CacheLevelConfig{"ideal", block, size, 0}};
}

}  // namespace sqt
