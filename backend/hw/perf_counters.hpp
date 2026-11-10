#pragma once
// Hardware event counters for the calling thread, via perf_event_open.
// Counts user-space events only, so it works at perf_event_paranoid <= 2.

#include <cstdint>
#include <string>
#include <vector>

namespace sqt {

struct CounterValue {
  std::string name;
  // False if the kernel or CPU refused the event; value is then meaningless.
  bool available = false;
  // Count between start() and stop(), scaled up if the event shared a
  // hardware counter with others.
  double value = 0;
  // Fraction of the interval the event was actually counting (1 = exact).
  double running = 0;
};

class PerfCounters {
 public:
  // branch_misses adds the "branch-misses" event. It is off by default: every extra event makes the others share the
  // hardware counters, which scales them up from a shorter window.
  explicit PerfCounters(bool branch_misses = false);
  ~PerfCounters();
  PerfCounters(const PerfCounters&) = delete;
  PerfCounters& operator=(const PerfCounters&) = delete;

  void start();
  void stop();
  std::vector<CounterValue> read() const;
  bool any_available() const;
  // Why counters are unavailable, when none could be opened.
  const std::string& error() const { return error_; }

 private:
  struct Slot {
    std::string name;
    int fd;
  };
  std::vector<Slot> slots_;
  std::string error_;
};

}  // namespace sqt
