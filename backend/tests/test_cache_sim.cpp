// Hand-built traces with known miss counts.

#include <cstdio>
#include <vector>

#include "cache_sim.hpp"

using namespace sqt;

static int failures = 0;
#define CHECK(cond)                                                 \
  do {                                                              \
    if (!(cond)) {                                                  \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);   \
      ++failures;                                                   \
    }                                                               \
  } while (0)

static Event ev(std::uint64_t addr, std::uint16_t size = 8, Access a = Access::Read) {
  return Event{addr, 0, 0, size, 0, static_cast<std::uint8_t>(a)};
}

int main() {
  {  // Sequential scan: one miss per block.
    std::vector<Event> t;
    for (std::uint64_t a = 0; a < 64 * 100; a += 8) t.push_back(ev(a));
    auto r = simulate(t, ideal_cache(64, 64 * 1000));
    CHECK(r.accesses == 800 && r.misses[0] == 100);
    CHECK(r.served[0] == 1 && r.served[1] == 0);
  }
  {  // LRU with two blocks: A B A C B -> the last B was evicted by C.
    std::vector<Event> t{ev(0), ev(64), ev(0), ev(128), ev(64)};
    auto r = simulate(t, ideal_cache(64, 128));
    CHECK(r.misses[0] == 4);
    CHECK(r.served[2] == 0 && r.served[4] == 1);
  }
  {  // Bigger blocks turn neighbours into hits.
    std::vector<Event> t{ev(0), ev(64), ev(128), ev(192)};
    CHECK(simulate(t, ideal_cache(64, 4096)).misses[0] == 4);
    CHECK(simulate(t, ideal_cache(256, 4096)).misses[0] == 1);
  }
  {  // An access straddling two blocks is one access but two block misses; the repeat hits both.
    std::vector<Event> t{ev(60, 8), ev(60, 8)};
    auto r = simulate(t, ideal_cache(64, 4096));
    CHECK(r.accesses == 2 && r.misses[0] == 2);
    CHECK(r.served[0] == 1 && r.served[1] == 0);
  }
  {  // Only one of the two blocks is cached: one miss.
    std::vector<Event> t{ev(0), ev(60, 8)};
    auto r = simulate(t, ideal_cache(64, 4096));
    CHECK(r.misses[0] == 2);
  }
  {  // Direct mapped, 2 sets: blocks 0 and 2 conflict, block 1 does not.
    std::vector<CacheLevelConfig> dm{{"L1", 64, 128, 1}};
    std::vector<Event> t{ev(0), ev(128), ev(0), ev(64), ev(64)};
    auto r = simulate(t, dm);
    CHECK(r.misses[0] == 4);
  }
  {  // Two levels: evicted from a 1-block L1, still in L2.
    std::vector<CacheLevelConfig> h{{"L1", 64, 64, 1}, {"L2", 64, 6400, 4}};
    std::vector<Event> t{ev(0), ev(64), ev(0)};
    auto r = simulate(t, h);
    CHECK(r.misses[0] == 3 && r.misses[1] == 2);
    CHECK(r.served[0] == 2 && r.served[2] == 1);
  }
  {  // Free events are not accesses; warm-up events are simulated but not counted.
    std::vector<Event> t{ev(0), ev(0, 64, Access::Free), ev(64), ev(0)};
    auto r = simulate(t, ideal_cache(64, 4096), 2);
    CHECK(r.served[1] == kNotAnAccess);
    CHECK(r.accesses == 2 && r.misses[0] == 1);
  }
  if (failures) return 1;
  std::printf("all tests passed\n");
  return 0;
}
