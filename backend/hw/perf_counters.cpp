// perf_event_open wrapper: one counter per generic event, opened for the calling thread, user space only.
// A counter the kernel refuses stays in the list with fd -1 and reads back as unavailable (never as 0).
// Used by bench/experiment.cpp and the profiling files in bench/.

#include "perf_counters.hpp"

#include <linux/perf_event.h>
#include <sys/ioctl.h>
#include <sys/syscall.h>
#include <unistd.h>

#include <cerrno>
#include <cstring>
#include <iterator>

namespace sqt {

namespace {

// perf_event_attr.config of a PERF_TYPE_HW_CACHE event: cache id | op << 8 | result << 16 (see perf_event_open(2)).
constexpr std::uint64_t cache_event(std::uint64_t cache, std::uint64_t op, std::uint64_t result) {
  return cache | (op << 8) | (result << 16);
}

struct EventSpec {
  const char* name;
  std::uint32_t type;
  std::uint64_t config;
};

// Generic kernel events only, so the same list works on Intel and AMD.
const EventSpec kEvents[] = {
    {"cycles", PERF_TYPE_HARDWARE, PERF_COUNT_HW_CPU_CYCLES},
    {"instructions", PERF_TYPE_HARDWARE, PERF_COUNT_HW_INSTRUCTIONS},
    {"L1d-loads", PERF_TYPE_HW_CACHE,
     cache_event(PERF_COUNT_HW_CACHE_L1D, PERF_COUNT_HW_CACHE_OP_READ, PERF_COUNT_HW_CACHE_RESULT_ACCESS)},
    {"L1d-load-misses", PERF_TYPE_HW_CACHE,
     cache_event(PERF_COUNT_HW_CACHE_L1D, PERF_COUNT_HW_CACHE_OP_READ, PERF_COUNT_HW_CACHE_RESULT_MISS)},
    {"LLC-load-misses", PERF_TYPE_HW_CACHE,
     cache_event(PERF_COUNT_HW_CACHE_LL, PERF_COUNT_HW_CACHE_OP_READ, PERF_COUNT_HW_CACHE_RESULT_MISS)},
    {"dTLB-load-misses", PERF_TYPE_HW_CACHE,
     cache_event(PERF_COUNT_HW_CACHE_DTLB, PERF_COUNT_HW_CACHE_OP_READ, PERF_COUNT_HW_CACHE_RESULT_MISS)},
};

}  // namespace

PerfCounters::PerfCounters(bool branch_misses) {
  std::vector<EventSpec> events(std::begin(kEvents), std::end(kEvents));
  if (branch_misses) events.push_back({"branch-misses", PERF_TYPE_HARDWARE, PERF_COUNT_HW_BRANCH_MISSES});
  for (const EventSpec& e : events) {
    perf_event_attr attr{};
    attr.size = sizeof(attr);
    attr.type = e.type;
    attr.config = e.config;
    attr.disabled = 1;
    attr.exclude_kernel = 1;
    attr.exclude_hv = 1;
    attr.read_format = PERF_FORMAT_TOTAL_TIME_ENABLED | PERF_FORMAT_TOTAL_TIME_RUNNING;
    int fd = static_cast<int>(syscall(SYS_perf_event_open, &attr, 0, -1, -1, 0));
    if (fd < 0 && error_.empty()) error_ = std::string("perf_event_open: ") + std::strerror(errno);
    slots_.push_back({e.name, fd});
  }
  if (any_available()) error_.clear();
}

PerfCounters::~PerfCounters() {
  for (const Slot& s : slots_)
    if (s.fd >= 0) close(s.fd);
}

bool PerfCounters::any_available() const {
  for (const Slot& s : slots_)
    if (s.fd >= 0) return true;
  return false;
}

void PerfCounters::start() {
  for (const Slot& s : slots_)
    if (s.fd >= 0) ioctl(s.fd, PERF_EVENT_IOC_RESET, 0);
  for (const Slot& s : slots_)
    if (s.fd >= 0) ioctl(s.fd, PERF_EVENT_IOC_ENABLE, 0);
}

void PerfCounters::stop() {
  for (const Slot& s : slots_)
    if (s.fd >= 0) ioctl(s.fd, PERF_EVENT_IOC_DISABLE, 0);
}

std::vector<CounterValue> PerfCounters::read() const {
  std::vector<CounterValue> out;
  for (const Slot& s : slots_) {
    CounterValue v;
    v.name = s.name;
    // The kernel multiplexes counters: scale the value by enabled/running time to estimate the full-run count.
    std::uint64_t buf[3] = {};  // value, time enabled, time running
    if (s.fd >= 0 && ::read(s.fd, buf, sizeof(buf)) == static_cast<ssize_t>(sizeof(buf)) && buf[2] > 0) {
      v.available = true;
      v.running = static_cast<double>(buf[2]) / static_cast<double>(buf[1]);
      v.value = static_cast<double>(buf[0]) / v.running;
    }
    out.push_back(v);
  }
  return out;
}

}  // namespace sqt
