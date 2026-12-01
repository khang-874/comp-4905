#pragma once
// Node allocators. The allocator decides where nodes land in memory, which is
// the variable this project studies, so it is swappable at run time.

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <memory>
#include <new>
#include <random>
#include <string>
#include <vector>

#ifdef __linux__
#include <sys/mman.h>
#endif

namespace sqt {

// Interface a tree uses for node memory. `free` gets the size back so simple allocators need not store it.
struct NodeAllocator {
  virtual ~NodeAllocator() = default;
  virtual void* alloc(std::size_t bytes) = 0;
  virtual void free(void* p, std::size_t bytes) = 0;
  virtual const char* name() const = 0;
};

// Whatever the system allocator does.
struct MallocAllocator final : NodeAllocator {
  void* alloc(std::size_t bytes) override { return ::operator new(bytes); }
  void free(void* p, std::size_t) override { ::operator delete(p); }
  const char* name() const override { return "malloc"; }
};

// Fixed-size slots, 64-byte aligned, carved from large chunks.
//   scatter == false: slots are handed out in address order (allocation order
//                     equals memory order).
//   scatter == true:  slots of each chunk are handed out in random order, which
//                     models a badly fragmented heap.
class ArenaAllocator final : public NodeAllocator {
 public:
  // slot_bytes is rounded up to a multiple of 64 (the cache line) so no node straddles two lines by accident.
  // chunk_slots is the number of slots per chunk, at least 64.
  ArenaAllocator(std::size_t slot_bytes, std::size_t chunk_slots, bool scatter, std::uint64_t seed = 1)
      : slot_((slot_bytes + 63) / 64 * 64),
        chunk_slots_(std::max<std::size_t>(chunk_slots, 64)),
        scatter_(scatter),
        rng_(seed) {}
  ~ArenaAllocator() override {
    for (void* c : chunks_) std::free(c);
  }
  // Pops the free list; the list is refilled one chunk at a time. A request larger than a slot is a bug in the
  // caller, so it throws.
  void* alloc(std::size_t bytes) override {
    if (bytes > slot_) throw std::bad_alloc();
    if (free_.empty()) grow();
    void* p = free_.back();
    free_.pop_back();
    return p;
  }
  // Reuses slots last in, first out. Chunks go back to the system only when the allocator is destroyed.
  void free(void* p, std::size_t) override { free_.push_back(p); }
  const char* name() const override { return scatter_ ? "scatter" : "arena"; }

 private:
  void grow() {
    // Page aligned, because madvise needs it.
    std::size_t bytes = (slot_ * chunk_slots_ + 4095) / 4096 * 4096;
    char* c = static_cast<char*>(std::aligned_alloc(4096, bytes));
    if (!c) throw std::bad_alloc();
#ifdef __linux__
    // Large chunks would otherwise get transparent huge pages, which hides
    // TLB misses for big trees only and makes sizes incomparable.
    madvise(c, bytes, MADV_NOHUGEPAGE);
#endif
    chunks_.push_back(c);
    std::size_t base = free_.size();
    // The free list is a stack, so push in reverse to pop in address order.
    for (std::size_t i = chunk_slots_; i-- > 0;) free_.push_back(c + i * slot_);
    if (scatter_) std::shuffle(free_.begin() + static_cast<std::ptrdiff_t>(base), free_.end(), rng_);
  }

  std::size_t slot_, chunk_slots_;
  bool scatter_;
  std::mt19937_64 rng_;
  std::vector<void*> chunks_;
  std::vector<void*> free_;
};

// Returns null for an unknown name ("arena", "scatter", "malloc").
// expected_nodes sizes the scatter chunk so shuffling spans the whole tree.
inline std::unique_ptr<NodeAllocator> make_allocator(const std::string& name, std::size_t node_bytes,
                                                     std::size_t expected_nodes, std::uint64_t seed = 1) {
  if (name == "arena") return std::make_unique<ArenaAllocator>(node_bytes, 4096, false, seed);
  if (name == "scatter")
    return std::make_unique<ArenaAllocator>(node_bytes, std::max<std::size_t>(expected_nodes, 4096), true, seed);
  if (name == "malloc") return std::make_unique<MallocAllocator>();
  return nullptr;
}

}  // namespace sqt
