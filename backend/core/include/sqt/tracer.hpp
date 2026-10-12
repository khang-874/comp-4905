#pragma once
// Access tracing. A tree is templated on a Tracer and reports every node field
// it reads or writes. NullTracer compiles to nothing, so hardware measurements
// run the uninstrumented structure; RecordingTracer keeps the full trace for
// the cache simulator and the visualizer.

#include <cstdint>
#include <vector>

namespace sqt {

enum class Access : std::uint8_t { Read = 0, Write = 1, Alloc = 2, Free = 3 };
enum class Op : std::uint8_t { Locate = 0, Insert = 1, Erase = 2, Range = 3, NN = 4 };

inline const char* op_name(Op op) {
  switch (op) {
    case Op::Locate: return "locate";
    case Op::Insert: return "insert";
    case Op::Erase: return "erase";
    case Op::Range: return "range";
    case Op::NN: return "nn";
  }
  return "?";
}

struct NullTracer {
  void begin(Op) {}
  void end() {}
  void touch(const void*, std::uint32_t, std::uint32_t, std::uint8_t, Access) {}
};

struct Event {
  std::uint64_t addr;   // first byte touched
  std::uint32_t node;   // node id
  std::uint32_t op;     // index into RecordingTracer::ops
  std::uint16_t size;   // bytes touched
  std::uint8_t level;   // skip level of the node
  std::uint8_t access;  // Access
};

struct OpRecord {
  Op type;
  std::uint64_t first;  // index of the first event
  std::uint64_t count;
};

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
