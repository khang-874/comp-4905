#pragma once
// Access tracing. A tree is templated on a Tracer and reports every node field
// it reads or writes. NullTracer compiles to nothing, so hardware measurements
// run the uninstrumented structure; RecordingTracer keeps the full trace for
// the cache simulator and the visualizer.

#include <cstdint>
#include <vector>

namespace sqt {

// What an event did to memory. Alloc and Free cover a whole node, so writes that initialise a fresh node are not
// reported separately.
enum class Access : std::uint8_t { Read = 0, Write = 1, Alloc = 2, Free = 3 };
// The kind of operation a group of events belongs to (set by begin/end).
enum class Op : std::uint8_t { Locate = 0, Insert = 1, Erase = 2, Range = 3, NN = 4 };

inline const char* op_name(Op op) {
  switch (op) {
    case Op::Locate:
      return "locate";
    case Op::Insert:
      return "insert";
    case Op::Erase:
      return "erase";
    case Op::Range:
      return "range";
    case Op::NN:
      return "nn";
  }
  return "?";
}

// Does nothing; the calls vanish after inlining. Use it for hardware measurements.
struct NullTracer {
  void begin(Op) {}
  void end() {}
  void touch(const void*, std::uint32_t, std::uint32_t, std::uint8_t, Access) {}
};

// One memory access of a tree operation. Events are 24 bytes; a trace of a long run is large, so cap memory.
struct Event {
  std::uint64_t addr;   // first byte touched
  std::uint32_t node;   // node id
  std::uint32_t op;     // index into RecordingTracer::ops
  std::uint16_t size;   // bytes touched
  std::uint8_t level;   // skip level of the node
  std::uint8_t access;  // Access
};

// The events of one operation are the contiguous range [first, first + count) of RecordingTracer::events.
struct OpRecord {
  Op type;
  std::uint64_t first;  // index of the first event
  std::uint64_t count;
};

// Keeps every access in order. Accesses outside a begin/end pair are dropped (no open operation), and so are all
// accesses while `enabled` is false (for example while the tree is being built and only queries are of interest).
struct RecordingTracer {
  std::vector<Event> events;
  std::vector<OpRecord> ops;
  bool enabled = true;

  void begin(Op op) {
    if (enabled) ops.push_back({op, events.size(), 0});
  }
  void end() {
    if (enabled && !ops.empty()) ops.back().count = events.size() - ops.back().first;
  }
  void touch(const void* p, std::uint32_t size, std::uint32_t node, std::uint8_t level, Access a) {
    if (!enabled || ops.empty()) return;
    events.push_back({reinterpret_cast<std::uint64_t>(p), node, static_cast<std::uint32_t>(ops.size() - 1),
                      static_cast<std::uint16_t>(size), level, static_cast<std::uint8_t>(a)});
  }
  void clear() {
    events.clear();
    ops.clear();
  }
};

}  // namespace sqt
