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
//   peek(c)                 head(c), traced     leaf: nothing read internal: head(c), traced
//                                               (tag says leaf)
//   point(c)                known(c).corner,    corner(c), the     corner(c), the leaf's own read
//                           untraced (peek      leaf's own read
//                           read the head)
//   is_leaf_child(c)        head(c).leaf()      the tag            the tag
//   kHasDead / is_dead(c)   false               false              tombstone32: bit 30 of the reference
//   kParentLinks            true                true               false (no parent field)
//   on_visit (walk)         none                none               records the cells of each level (the
//                                                                  Walk), because a node has no parent field
//   whole (a tree callable) recursive           recursive          tower32: the whole-cell shortcut, then a
//                           report_all          report_all         branch-free iterative walk; the others the
//                                                                  same iterative walk (tree file)
//
// The hooks that are not plain field reads:
//   * leaf_by_tag(r): a compact tree knows from the reference alone that r is a leaf, so a search that meets a leaf
//     child stops without loading it. The baseline has no tag; it learns that a child is a leaf from the head it
//     reads, and the read is traced. `kLeafTag` says which of the two holds, so code that must not load a node
//     the tag already rules out can say so.
//   * peek(c) / point(c): how a query looks at a child c that is not nil. peek(c) reads what is needed to tell a
//     leaf from a cell: the head for a cell (and, in the baseline, for a leaf too, because its head holds the point),
//     nothing for a tagged leaf. point(c) then gives a leaf's point: in the baseline it is already read (untraced
//     here), in the compact trees it is the leaf's own traced read, made only where the point is really needed.
//   * is_leaf_child(c): the leaf test of a walk that reports every leaf of a subtree and reads no cell heads
//     (report_all): the tag where there is one, the head read in the baseline.
//   * is_dead(c): tombstone32's erase marks the reference to a leaf dead without touching the leaf, so every query
//     skips a dead reference before reading it. A layout without dead marks has kHasDead == false and is_dead is
//     the constant false, so the tests vanish.
//   * on_visit(level, depth, ref): `locate_all` calls it for every cell of `level` it passes through, `depth` 0
//     being the cell it entered the level at. A tree that has no parent field uses it to record the walk (insert and
//     erase need the parents of cells on the path); the others pass NoVisit, which does nothing.
//   * whole(m, cell, count, out): the box and ball queries, and the critical-square search, report a cell that lies
//     wholly inside the region by calling this tree-supplied callable. The default, SubtreeReport, walks the
//     subtree recursively through the layout. compact32 passes its own: a branch-free iterative walk that counts
//     leaves without reading them, and, for tower32 in 2D without a tracer, the whole-cell shortcut that answers
//     from the Morton-order arrays. Its code stays in compact32_quadtree.hpp; this file only shows where it plugs
//     in. (The two walks read the same cells; only the order of reads and the leaf reads differ, so a variant that
//     wants a different walk has to supply it.)
//
// Updates share only helpers (random_height, splice, unlink_leaf, drop_empty_levels): insert and erase stay in each
// tree, because how a tree finds a parent (a field, a recorded walk) and what erase does (unlink, or mark dead) are
// real differences. The two hooks they need: kParentLinks (does a node store its parent, so splice must update it) and
// the callables `has_parent(n, level)` / `parent_of(n, level)` that unlink_leaf and splice are given.

#include <array>
#include <bit>
#include <concepts>
#include <cstddef>
#include <limits>
#include <optional>
#include <queue>
#include <unordered_set>
#include <utility>
#include <vector>

#include "sqt/point.hpp"

namespace sqt::algo {

// For a small helper on a hot path that the compiler might otherwise leave as a call: the shared loops call it many
// times per operation (leaf_of once per skip level in erase), where the per-tree code it replaced was inlined.
#if defined(__GNUC__) || defined(__clang__)
#define SQT_HOT_INLINE [[gnu::always_inline]] inline
#else
#define SQT_HOT_INLINE inline
#endif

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
  { L::kHasDead } -> std::convertible_to<bool>;
  { L::kParentLinks } -> std::convertible_to<bool>;
  { m.is_dead(r) } -> std::convertible_to<bool>;
  { m.is_leaf_child(r) } -> std::convertible_to<bool>;
  { m.peek(r).leaf() } -> std::convertible_to<bool>;
  { m.peek(r).k } -> std::convertible_to<int>;
  { m.peek(r).corner == m.peek(r).corner } -> std::convertible_to<bool>;
  { m.point(r) == m.point(r) } -> std::convertible_to<bool>;
};

// What a layout must also offer for the update helpers at the end of this file. Every write is traced by the layout.
template <class L>
concept SkipUpdatableLayout = SkipLayout<L> && requires(L& m, typename L::Ref r, int q) {
  m.set_child(r, q, r);
  m.add_nchild(r, q);
  m.free_node(r);
};

// The most levels a tree can have; a path of cells has this many entries.
inline constexpr int kMaxSkipLevels = 32;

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
SQT_HOT_INLINE typename L::Ref descend(const L& m, typename L::Ref n, const Point<D>& a, const Point<D>& b,
                                       OnVisit&& visit, int level) {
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
SQT_HOT_INLINE void locate_all(const L& m, typename L::Ref top, int levels, const Point<D>& a, const Point<D>& b,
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
SQT_HOT_INLINE typename L::Ref leaf_of(const L& m, typename L::Ref n, const Point<D>& p) {
  const typename L::Ref c = m.child(n, quadrant(p, m.known(n).k));
  if (m.is_nil(c)) return m.nil();
  if constexpr (L::kLeafTag) {
    // The tag says whether c is a leaf; only a leaf's point is read. Erase calls this on every level, so it reads
    // the point directly instead of building a head view.
    if (!m.leaf_by_tag(c)) return m.nil();
    return m.point(c) == p ? c : m.nil();
  } else {
    const auto& h = m.head(c);
    return h.leaf() && h.corner == p ? c : m.nil();
  }
}

// --- queries ---------------------------------------------------------------------------------------------------
// The paper's range queries and the nearest-neighbour search. Each returns what the tree's public method returns; the
// tree wraps the call in the tracer's begin/end. A query locates its region on the skip levels (locate_all) and then
// searches below the cell it found.

// Counts a leaf and, if the caller wants them, copies its point.
template <std::size_t D>
inline void report(const Point<D>& pt, std::size_t& count, std::vector<Point<D>>* out) {
  ++count;
  if (out) out->push_back(pt);
}

// Reports every leaf under n with no per-point test (the whole cell is known to be inside the region). Counting
// reads no leaf where the reference has a tag; listing the points reads them.
template <std::size_t D, SkipLayout L>
void report_all(const L& m, typename L::Ref n, std::size_t& count, std::vector<Point<D>>* out) {
  for (int q = 0; q < (1 << D); ++q) {
    const typename L::Ref c = m.child(n, q);
    if (m.is_nil(c)) continue;
    if (m.is_leaf_child(c)) {
      ++count;
      if (out) out->push_back(m.point(c));
    } else {
      report_all<D>(m, c, count, out);
    }
  }
}

// The default `whole`: report a cell wholly inside the region by walking its subtree through the layout.
struct SubtreeReport {
  template <class L, std::size_t D>
  void operator()(const L& m, typename L::Ref n, std::size_t& count, std::vector<Point<D>>* out) const {
    static_assert(!L::kHasDead, "report_all ignores dead marks: a layout with them must pass its own whole()");
    report_all<D>(m, n, count, out);
  }
};

// Walks level 0 below n for a box query. r is the exact box, outer is r grown by the eps margin: a cell inside
// `outer` is reported whole (by `whole`), a cell outside r is skipped, anything else is searched. n's head must be
// read.
template <std::size_t D, SkipLayout L, class Whole = SubtreeReport>
void range_visit(const L& m, typename L::Ref n, const Box<D>& r, const Box<D>& outer, std::size_t& count,
                 std::vector<Point<D>>* out, Whole&& whole = {}) {
  const auto& hn = m.known(n);
  for (int q = 0; q < (1 << D); ++q) {
    const Box<D> qb = quadrant_box(hn.corner, hn.k, q);
    if (box_disjoint(qb, r)) continue;
    const typename L::Ref c = m.child(n, q);
    if (m.is_nil(c)) continue;
    const auto& h = m.peek(c);
    if (h.leaf()) {
      if (m.is_dead(c)) continue;
      const Point<D> pt = m.point(c);
      if (box_contains(r, pt)) report<D>(pt, count, out);
      continue;
    }
    const Box<D> cb = cell_box(h.corner, h.k);
    if (box_disjoint(cb, r)) continue;
    if (box_inside(outer, cb))
      whole(m, c, count, out);
    else
      range_visit<D>(m, c, r, outer, count, out, whole);
  }
}

// Reports every point inside r. Whole subtrees are reported without per-point tests once their cell lies inside r
// grown by eps times its longest side, so points within that margin may also be reported. Simplified from the paper:
// the skip levels find the smallest interesting cell containing the box, and the search below it walks level 0
// directly instead of jumping between critical squares. `top` is the root of level `levels - 1`.
template <std::size_t D, SkipLayout L, class Whole = SubtreeReport>
std::size_t approx_range(const L& m, typename L::Ref top, int levels, const Box<D>& r, double eps,
                         std::vector<Point<D>>* out = nullptr, Whole&& whole = {}) {
  std::size_t count = 0;
  const Box<D> outer = grown_box(r, eps);
  const auto [a, b, empty] = clip_box(r);
  if (!empty) {
    typename L::Ref path[kMaxSkipLevels];
    locate_all<D>(m, top, levels, a, b, path);
    range_visit<D>(m, path[0], r, outer, count, out, whole);
  }
  return count;
}

// The same walk for a ball: a cell is "out" if it misses the ball, "in" if it lies inside the ball grown by eps * r
// (reported whole), and "stabbing" otherwise.
template <std::size_t D, SkipLayout L, class Whole = SubtreeReport>
void ball_visit(const L& m, typename L::Ref n, const Ball<D>& b, std::size_t& count, std::vector<Point<D>>* out,
                Whole&& whole = {}) {
  const auto& hn = m.known(n);
  for (int q = 0; q < (1 << D); ++q) {
    const Box<D> qb = quadrant_box(hn.corner, hn.k, q);
    if (dist2(b.c, qb) > b.r2) continue;
    const typename L::Ref ch = m.child(n, q);
    if (m.is_nil(ch)) continue;
    const auto& h = m.peek(ch);
    if (h.leaf()) {
      if (m.is_dead(ch)) continue;
      const Point<D> pt = m.point(ch);
      if (dist2(b.c, pt) <= b.r2) report<D>(pt, count, out);
      continue;
    }
    const Box<D> cb = cell_box(h.corner, h.k);
    if (dist2(b.c, cb) > b.r2) continue;
    if (far_dist2(b.c, cb) <= b.outer2)
      whole(m, ch, count, out);
    else
      ball_visit<D>(m, ch, b, count, out, whole);
  }
}

// The paper's range query region (Section 5): a ball with centre c and radius r, and a ring around it, the points at
// distance in (r, (1 + eps) * r], that may also be reported. Every point within r is reported; no point farther than
// (1 + eps) * r is. This changes only the region; the search is that of approx_range.
template <std::size_t D, SkipLayout L, class Whole = SubtreeReport>
std::size_t approx_range_ball(const L& m, typename L::Ref top, int levels, const Point<D>& c, double r, double eps,
                              std::vector<Point<D>>* out = nullptr, Whole&& whole = {}) {
  std::size_t count = 0;
  const auto [a, b, empty] = clip_ball(c, r);
  if (!empty) {
    const double grown = (1 + eps) * r;
    typename L::Ref path[kMaxSkipLevels];
    locate_all<D>(m, top, levels, a, b, path);
    ball_visit<D>(m, path[0], Ball<D>{c, r * r, grown * grown}, count, out, whole);
  }
  return count;
}

// The state of one critical-square search. The marks are kept in these small tables local to the query, not in the
// nodes, so a node keeps its size; reads of the tables are not reported to the tracer, reads of the tree are.
template <std::size_t D, class Ref>
struct CriticalWalk {
  Ball<D> ball;
  std::unordered_set<Ref> init_red,
      seen;                     // the red cells carried down from the level above; the cells done on this level
  std::vector<Ref> green, red;  // critical squares of this level; first cells of the runs of this level
  std::size_t count = 0;
  std::vector<Point<D>>* out = nullptr;
  std::vector<std::pair<Point<D>, int>>* critical = nullptr;  // (corner, k) of the critical squares of level 0
};

// p (on level `lvl`) is a stabbing cell whose head has been read. Follows the run of cells that cover the same part
// of the ball down to its last cell, a critical square, and starts a new run at each stabbing child of that square.
// Turns back at the cells in init_red. On level 0, a critical square reports its leaves inside the ball and the
// points under its in-cell children (by `whole`). A leaf is looked at only through peek, so a compact tree reads a
// leaf's point only on level 0, under a critical square.
template <std::size_t D, SkipLayout L, class Whole = SubtreeReport>
void find_critical(const L& m, typename L::Ref p, int lvl, CriticalWalk<D, typename L::Ref>& w, Whole&& whole = {}) {
  using Ref = typename L::Ref;
  const Ball<D>& b = w.ball;
  if (!w.seen.insert(p).second) return;
  const auto& hp = m.known(p);
  const Box<D> pb = cell_box(hp.corner, hp.k);
  // A child of p classified against the ball.
  struct Kid {
    Ref n;
    Box<D> box;
    int kind;  // 0 leaf, 2 in (inside the grown ball), 3 stabbing; cells that miss the ball are not kept
  };
  std::array<Kid, (1 << D)> kids;
  int nk = 0;
  for (int q = 0; q < (1 << D); ++q) {
    // A quadrant that misses the ball holds only out-cells; they need no read.
    const Box<D> qb = quadrant_box(hp.corner, hp.k, q);
    if (dist2(b.c, qb) > b.r2) continue;
    const Ref ch = m.child(p, q);
    if (m.is_nil(ch) || m.is_dead(ch)) continue;
    Kid& k = kids[static_cast<std::size_t>(nk)];
    k.n = ch;
    const auto& h = m.peek(ch);
    if (h.leaf()) {
      k.kind = 0;
    } else {
      k.box = cell_box(h.corner, h.k);
      if (dist2(b.c, k.box) > b.r2) continue;
      k.kind = far_dist2(b.c, k.box) <= b.outer2 ? 2 : 3;
    }
    ++nk;
  }
  for (int i = 0; i < nk; ++i) {
    const Kid& k = kids[static_cast<std::size_t>(i)];
    if (k.kind == 3 && covers_same_part(pb, k.box, b)) {  // p is not critical: the run goes on
      if (!w.init_red.count(k.n)) find_critical<D>(m, k.n, lvl, w, whole);
      return;
    }
  }
  w.green.push_back(p);
  if (lvl == 0) {
    if (w.critical) w.critical->push_back({hp.corner, hp.k});
    for (int i = 0; i < nk; ++i) {
      const Kid& k = kids[static_cast<std::size_t>(i)];
      if (k.kind == 0) {
        const Point<D> pt = m.point(k.n);
        if (dist2(b.c, pt) <= b.r2) report<D>(pt, w.count, w.out);
      } else if (k.kind == 2) {
        whole(m, k.n, w.count, w.out);
      }
    }
  }
  for (int i = 0; i < nk; ++i) {
    const Kid& k = kids[static_cast<std::size_t>(i)];
    if (k.kind != 3) continue;
    w.red.push_back(k.n);
    if (!w.init_red.count(k.n)) find_critical<D>(m, k.n, lvl, w, whole);
  }
}

// The paper's range query (Section 5) with its region and its search. The result is that of approx_range_ball. The
// critical squares (stabbing cells whose children each cover less of the ball than they do) are found on the top level
// first, then level by level: the critical squares ("green") and the first cell of each run of cells that cover the
// same part of the ball ("red") of level i + 1 are carried to level i through the down links. The search of level i
// starts at the green cells and turns back at the red ones, so it looks at O(1) cells per critical square on each
// level. `critical` receives the (corner, k) of the critical squares of level 0, for the tests. `top` and `bottom`
// are the roots of the top level (levels - 1) and of level 0; size is the number of points.
template <std::size_t D, SkipLayout L, class Whole = SubtreeReport>
std::size_t approx_range_ball_critical(const L& m, typename L::Ref top, typename L::Ref bottom, int levels,
                                       std::size_t size, const Point<D>& c, double r, double eps,
                                       std::vector<Point<D>>* out = nullptr,
                                       std::vector<std::pair<Point<D>, int>>* critical = nullptr, Whole&& whole = {}) {
  using Ref = typename L::Ref;
  if (!(size > 0 && r >= 0)) return 0;
  const double grown = (1 + eps) * r;
  CriticalWalk<D, Ref> w{Ball<D>{c, r * r, grown * grown}, {}, {}, {}, {}, 0, out, critical};
  const auto& hr = m.head(top);
  const Box<D> rb = cell_box(hr.corner, hr.k);
  if (dist2(c, rb) <= w.ball.r2) {
    if (far_dist2(c, rb) <= w.ball.outer2) {
      whole(m, bottom, w.count, w.out);  // the whole domain lies inside the grown ball
    } else {
      std::vector<Ref> start;
      find_critical<D>(m, top, levels - 1, w, whole);
      for (int lvl = levels - 2; lvl >= 0; --lvl) {
        start.clear();
        w.init_red.clear();
        w.seen.clear();
        for (Ref g : w.green) {
          const Ref d = m.down(g);
          m.head(d);
          start.push_back(d);
        }
        for (Ref x : w.red) w.init_red.insert(m.down(x));
        w.green.clear();
        w.red.clear();
        for (Ref g : start) find_critical<D>(m, g, lvl, w, whole);
      }
    }
  }
  return w.count;
}

// Returns a point whose distance to q is at most (1 + eps) times the true nearest distance, or nothing for an empty
// tree. Simplified from the paper: the skip levels locate q to seed the search with a nearby point (the first live
// leaf found by going down through first children from the cell the location ended at), then a best-first search
// runs over level 0.
template <std::size_t D, SkipLayout L>
std::optional<Point<D>> approx_nn(const L& m, typename L::Ref top, typename L::Ref bottom, int levels, std::size_t size,
                                  const Point<D>& q, double eps) {
  using Ref = typename L::Ref;
  if (size == 0) return std::nullopt;
  Ref path[kMaxSkipLevels];
  locate_all<D>(m, top, levels, q, q, path);
  Ref s = path[0];
  Point<D> best{};
  double best2 = std::numeric_limits<double>::infinity();
  for (;;) {
    Ref next = m.nil();
    for (int i = 0; i < (1 << D) && m.is_nil(next); ++i) {
      const Ref c = m.child(s, i);
      if (!m.is_dead(c)) next = c;
    }
    if (L::kHasDead && m.is_nil(next)) break;  // dead marks only: nothing live here, the search below finds the nearest
    if (m.peek(next).leaf()) {
      best = m.point(next);
      best2 = dist2(q, best);
      break;
    }
    s = next;
  }
  const double f = (1 + eps) * (1 + eps);

  using Item = std::pair<double, Ref>;
  std::priority_queue<Item, std::vector<Item>, std::greater<Item>> pq;
  pq.push({0.0, bottom});
  while (!pq.empty()) {
    auto [d2, n] = pq.top();
    pq.pop();
    if (d2 * f >= best2) break;
    for (int i = 0; i < (1 << D); ++i) {
      const Ref c = m.child(n, i);
      if (m.is_nil(c)) continue;
      const auto& h = m.peek(c);
      if (h.leaf()) {
        if (m.is_dead(c)) continue;
        const Point<D> pt = m.point(c);
        const double dd = dist2(q, pt);
        if (dd < best2) {
          best2 = dd;
          best = pt;
        }
      } else {
        const double dd = dist2(q, cell_box(h.corner, h.k));
        if (dd * f < best2) pq.push({dd, c});
      }
    }
  }
  return best;
}

// --- update helpers ------------------------------------------------------------------------------------------------
// insert and erase stay in each tree; these are the pieces that are the same.

// Number of fair coin flips that come up heads before the first tails (countr_one of random bits), so a point reaches
// level h with probability 2^-h. Capped at the top allowed level.
template <int MaxLevels, class Rng>
int random_height(Rng& rng) {
  const int h = std::countr_one(rng());
  return h < MaxLevels - 1 ? h : MaxLevels - 1;
}

// Removes the non-root cell n, left with a single child: the child takes n's place under n's parent (compression).
// `parent_of()` finds the parent: a stored field (baseline, compact) or a recorded walk (compact32). Where nodes store
// their parent, the child's link is updated too.
template <std::size_t D, SkipUpdatableLayout L, class ParentOf>
void splice(L& m, typename L::Ref n, ParentOf&& parent_of) {
  using Ref = typename L::Ref;
  Ref only = m.nil();
  for (int i = 0; i < (1 << D) && m.is_nil(only); ++i) only = m.child(n, i);
  const Ref par = parent_of();
  const auto& hp = m.head(par);
  m.set_child(par, quadrant(m.known(n).corner, hp.k), only);
  if constexpr (L::kParentLinks) m.set_parent(only, par);
  m.free_node(n);
}

// The unlinking half of erase, top down so that no `down` link ever refers to a freed node: on every level that has a
// leaf for p under path[lvl], the leaf is cut out and freed, and a cell left with one child is spliced out unless it
// is the root of its level. `has_parent(n, lvl)` is that test (the parent link, or comparison with the level's root);
// `parent_of(n, lvl)` is what splice is given. p must be present on level 0.
template <std::size_t D, SkipUpdatableLayout L, class HasParent, class ParentOf>
void unlink_leaf(L& m, int levels, const typename L::Ref* path, const Point<D>& p, HasParent&& has_parent,
                 ParentOf&& parent_of) {
  for (int lvl = levels - 1; lvl >= 0; --lvl) {
    const typename L::Ref n = path[lvl];
    const typename L::Ref c = leaf_of<D>(m, n, p);
    if (m.is_nil(c)) continue;
    m.set_child(n, quadrant(p, m.known(n).k), m.nil());
    m.add_nchild(n, -1);
    m.free_node(c);
    if (m.known(n).nchild == 1 && has_parent(n, lvl)) splice<D>(m, n, [&] { return parent_of(n, lvl); });
  }
}

// Drops the empty roots at the top of the skip list (never level 0). roots[i] is the root of level i.
template <SkipUpdatableLayout L>
void drop_empty_levels(L& m, std::vector<typename L::Ref>& roots) {
  while (roots.size() > 1 && m.head(roots.back()).nchild == 0) {
    m.free_node(roots.back());
    roots.pop_back();
  }
}

}  // namespace sqt::algo
