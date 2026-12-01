#pragma once
// The skip quadtree's search, written once.
//
// Every tree variant (baseline, compact, compact32, tower32, tombstone32) runs the paper's algorithm: a point or a
// box is located on the top level, then on each level below it starting from the cell `down` points to. What differs
// between the variants is the layout: how a reference is written, how big a node is, where a node lives, which fields
// it has. So the algorithm lives here as function templates, and each tree supplies its layout as a class `Mem`
// (its traced field access) that offers the small set of operations named by the concept SkipLayout. A tree file then
// shows only what its layout does differently.
//
// Everything here reads nodes only through the layout, so the memory accesses reported to the tracer are those of
// the layout's own calls, in the order of the code below. Nothing is virtual, nothing is allocated, and every hook is
// resolved at compile time, so a Release build with the NullTracer compiles to the same loop as hand-written code.
//
// What a layout provides, and what each variant does for it:
//
//   hook                    baseline            compact            compact32 / tower32 / tombstone32
//   ----------------------  ------------------  -----------------  ---------------------------------
//   Ref                     Node* (8 bytes)     32-bit tagged      32-bit tagged
//   nil() / is_nil(r)       nullptr             kNil               kNil
//   kLeafTag                false               true               true
//   leaf_by_tag(r)          false               tag bit 31         tag bit 31 (ignores the dead mark)
//   head(r) / known(r)      16-byte head,       16-byte head, or   16-byte head, or the leaf's point;
//                           leaf has k == 0     the leaf's point   known(r) is the untraced re-read
//   child(n, q), down(n)    8-byte pointers     4-byte refs        4-byte refs
//   on_visit (walk)         none                none               records the cells of each level (the
//                                                                  Walk), because a node has no parent field
//
// The two hooks that are not plain field reads:
//   * leaf_by_tag(r): a compact tree knows from the reference alone that r is a leaf, so a search that meets a leaf
//     child stops without loading it. The baseline has no tag; it learns that a child is a leaf from the head it
//     reads, and the read is traced. `kLeafTag` says which of the two holds, so code that must not load a node
//     the tag already rules out can say so.
//   * on_visit(level, depth, ref): `locate_all` calls it for every cell of `level` it passes through, `depth` 0
//     being the cell it entered the level at. A tree that has no parent field uses it to record the walk (insert and
//     erase need the parents of cells on the path); the others pass NoVisit, which does nothing.

#include <concepts>
#include <cstddef>

#include "sqt/point.hpp"

namespace sqt::algo {

// What a tree's Mem must offer so the algorithms below run on it. A traced read is any call that reports to the
// tracer: head, child, down. `known` is the untraced re-read of a head this operation has already read.
template <class L>
concept SkipLayout = requires(const L& m, typename L::Ref r, int q) {
  typename L::Ref;
  { L::kLeafTag } -> std::convertible_to<bool>;
  { m.nil() } -> std::same_as<typename L::Ref>;
  { m.is_nil(r) } -> std::convertible_to<bool>;
  { m.leaf_by_tag(r) } -> std::convertible_to<bool>;
  { m.known(r).k } -> std::convertible_to<int>;
  { m.head(r).k } -> std::convertible_to<int>;
  { m.head(r).leaf() } -> std::convertible_to<bool>;
  { m.head(r).corner == m.head(r).corner } -> std::convertible_to<bool>;
  { m.child(r, q) } -> std::same_as<typename L::Ref>;
  { m.down(r) } -> std::same_as<typename L::Ref>;
};

// The on_visit of a tree that records nothing.
struct NoVisit {
  template <class Ref>
  void operator()(int /*level*/, int /*depth*/, Ref /*cell*/) const {}
};

// Deepest cell reachable from n (within n's level) that contains both a and b. n's head must already have been
// read. It stops at the last stored cell that still contains the whole query, so a point query (a == b) ends at the
// cell whose child slot for p is the only place p can be. A child that is a leaf, or whose cell does not contain
// both corners, ends the walk. `visit(level, depth, cell)` is called for n (depth 0) and for each cell entered.
template <std::size_t D, SkipLayout L, class OnVisit>
typename L::Ref descend(const L& m, typename L::Ref n, const Point<D>& a, const Point<D>& b, OnVisit&& visit,
                        int level) {
  int depth = 0;
  visit(level, depth, n);
  for (;;) {
    const int k = m.known(n).k;
    const int q = quadrant(a, k);
    if (q != quadrant(b, k)) return n;
    const typename L::Ref c = m.child(n, q);
    if (m.is_nil(c) || m.leaf_by_tag(c)) return n;
    const auto& h = m.head(c);
    // With a tag, c is known not to be a leaf here; without one, the head just read says so.
    if ((!L::kLeafTag && h.leaf()) || !cell_contains(h.corner, h.k, a) || !cell_contains(h.corner, h.k, b)) return n;
    n = c;
    visit(level, ++depth, n);
  }
}

// path[i] = smallest stored cell of level i containing both a and b. Starts at `top`, the root of the top level
// (levels - 1), and after each level follows `down` to the same cell one level lower, so the search on level i starts
// next to the answer instead of at the root. path must hold `levels` entries.
template <std::size_t D, SkipLayout L, class OnVisit = NoVisit>
void locate_all(const L& m, typename L::Ref top, int levels, const Point<D>& a, const Point<D>& b,
                typename L::Ref* path, OnVisit&& visit = {}) {
  typename L::Ref n = top;
  m.head(n);
  for (int lvl = levels - 1;; --lvl) {
    n = descend<D>(m, n, a, b, visit, lvl);
    path[lvl] = n;
    if (lvl == 0) break;
    n = m.down(n);
    m.head(n);
  }
}

// The leaf holding exactly p directly under n, or nil. n's head must already have been read. With a leaf tag, a child
// that is not a leaf is rejected without being loaded; the baseline reads the child's head to find out.
template <std::size_t D, SkipLayout L>
typename L::Ref leaf_of(const L& m, typename L::Ref n, const Point<D>& p) {
  const typename L::Ref c = m.child(n, quadrant(p, m.known(n).k));
  if (m.is_nil(c)) return m.nil();
  if (L::kLeafTag && !m.leaf_by_tag(c)) return m.nil();
  const auto& h = m.head(c);
  return h.leaf() && h.corner == p ? c : m.nil();
}

}  // namespace sqt::algo
