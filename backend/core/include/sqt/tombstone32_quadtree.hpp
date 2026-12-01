#pragma once
// What tombstone32 adds to tower32: the bookkeeping of dead leaves. Erase does not unlink anything; it sets a dead mark
// in the reference to the level-0 leaf, so the tree keeps its shape and an erase costs a locate plus one 4-byte write.
// Dead leaves stay in the pools, so something must decide when to throw them away: TombstoneState counts them and says
// when the tree should be rebuilt from its live points (the threshold, default half of all level-0 leaves).
//
// Why a component: compact32_quadtree.hpp keeps the visible `if constexpr (Tombstone)` branches of insert and erase
// (the one-bit erase and the revive) and the mark itself (`kDead`, `is_dead`, `live_leaf`, part of the reference
// encoding); this file keeps the counting and the rebuild decision, which have nothing to do with the node format.
// The tree holds a TombstoneState only when its Tombstone parameter is true.
//
// Measured in docs/findings.md, "The tombstone variant: erase cost, query tax and the rebuild threshold". The name is
// not `Tombstone` because that is the tree's template parameter.

#include <cstddef>

namespace sqt {

class TombstoneState {
 public:
  // Dead level-0 leaves still stored.
  std::size_t dead() const { return ndead_; }
  std::size_t auto_rebuilds() const { return auto_rebuilds_; }
  void mark_dead() { ++ndead_; }
  void revive() { --ndead_; }
  void clear() { ndead_ = 0; }  // the tree was rebuilt from its live points

  // A negative fraction never rebuilds; the tree is rebuilt from its live points after an erase leaves more than
  // `frac` of its level-0 leaves dead (and at least min_dead of them, so a tiny tree is not rebuilt on every erase).
  void set_threshold(double frac, std::size_t min_dead) {
    rebuild_dead_ = frac;
    min_dead_ = min_dead;
  }
  double threshold() const { return rebuild_dead_; }

  // True when the dead leaves exceed the threshold; `live` is the number of live points.
  bool should_rebuild(std::size_t live) const {
    return rebuild_dead_ >= 0 && ndead_ >= min_dead_ &&
           static_cast<double>(ndead_) > rebuild_dead_ * static_cast<double>(ndead_ + live);
  }
  void note_rebuild() { ++auto_rebuilds_; }

 private:
  std::size_t ndead_ = 0;
  double rebuild_dead_ = 0.5;
  std::size_t min_dead_ = 16, auto_rebuilds_ = 0;
};

}  // namespace sqt
