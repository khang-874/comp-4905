#pragma once
// Skip quadtree with 32-byte internal nodes and 8-byte leaves. Same algorithm, invariants and public operations as
// SkipQuadtree and CompactSkipQuadtree (see compact_quadtree.hpp for the tagged 32-bit references and the pools);
// what differs is that nodes carry no `parent` link, so two internal nodes share one 64-byte cache line.
//
//  * Internal node, D == 2: corner (8), k (1), nchild (1), down (4), child[4] (16) = 32 bytes.
//  * Leaf: the point (8 bytes). A leaf's `down` is not stored: no operation follows it.
//  * The skip level of a node is not stored either. It sits in side tables that only the tracer and the invariant
//    check read, never an operation.
//
// What the missing `parent` costs. Updates used to read it in two places, and both now get the answer another way:
//  * insert needs the copy, one level down, of a newly created cell. That copy is on the walk locate_all just made
//    at that level (every cell containing p), or was created a moment ago at that level in the same insert.
//  * erase needs the parent of a node that is left with one child. Usually it is the previous cell on the walk. When
//    the node is the first cell of the walk (the walk entered that level at it), the parent is found by descending
//    from the root of that level, which costs extra reads but happens only when a cell disappears.
//
// The NodeAllocator argument of the constructor is accepted for the common interface and ignored.
//
// With Tombstone = true (the `tombstone32` variant) erase does not unlink anything: it finds the level-0 leaf and sets
// a dead mark in the reference to it, in the parent's child slot (bit 30 of the 32-bit reference; the leaf itself is a
// bare 8-byte point with no spare bit). Every read path already reads that slot, so it sees the mark at no extra
// memory access, and erase costs a locate plus one 4-byte write. The tree keeps its exact shape: the node counts, the
// copies of the point on the higher levels and the cells above it stay, so `check_invariants` stays strict, and an
// insert of the same point revives the leaf by clearing the mark. When dead leaves exceed a fraction of all level-0
// leaves (set_rebuild_threshold, default 0.5, negative for never) the tree is rebuilt from its live points with
// bulk_build. size() is the number of live points; node_count() counts every node still stored, dead leaves included.
// With Tombstone = false every dead-mark branch is a compile-time constant and the code is the tower32 code.

#include <algorithm>
#include <array>
#include <bit>
#include <cassert>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <map>
#include <new>
#include <optional>
#include <queue>
#include <random>
#include <string>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "sqt/allocator.hpp"
#include "sqt/compact_quadtree.hpp"
#include "sqt/point.hpp"
#include "sqt/tracer.hpp"

namespace sqt {

// Nodes are placed in the order they are created, so the copies of a cell made by different inserts end up far apart.
// relayout() re-places every node so that the copies of a cell follow each other ("tower" order); with
// RelayoutAfterBuild set, the benchmark calls it once after building the tree.
template <int D, class Tracer = NullTracer, bool RelayoutAfterBuild = false, bool Tombstone = false>
class Compact32Impl {
 public:
  static constexpr int kFanout = 1 << D;
  static constexpr int kMaxLevels = 32;

  // A Ref names a node: bit 31 set means leaf, the low bits are the slot index in that type's pool, kNil (all ones)
  // means none. In a tombstone tree bit 30 of a leaf Ref is the dead mark, so leaf indices stay below 2^30.
  using Ref = std::uint32_t;
  static constexpr Ref kNil = 0xffffffffu;
  static constexpr Ref kLeafBit = 0x80000000u;
  static bool is_leaf(Ref r) { return r != kNil && (r & kLeafBit) != 0; }
  // The dead mark of a tombstone tree: bit 30 of a leaf reference (a node reference never has it: the pools stay below
  // 2^30 entries).
  static constexpr bool kTombstone = Tombstone;
  static constexpr Ref kDead = Tombstone ? 0x40000000u : 0u;
  static constexpr Ref kIndex = ~(kLeafBit | kDead);  // the pool index of a leaf reference
  static constexpr bool is_dead(Ref r) {
    return kDead != 0 && r != kNil && (r & (kLeafBit | kDead)) == (kLeafBit | kDead);
  }
  static constexpr Ref strip(Ref r) { return r == kNil ? r : r & ~kDead; }
  // 1 for a live leaf reference, 0 for a dead one, a node or kNil; arithmetic, for the branch-free walks.
  static constexpr Ref live_leaf(Ref c) {
    return (c >> 31) & static_cast<Ref>(c != kNil) & (kDead != 0 ? (~(c >> 30) & 1u) : 1u);
  }

  // Internal node, half a cache line: no parent and no level (see the file header). k is at least 1 here.
  struct alignas(32) Node {
    Point<D> corner;
    std::uint8_t k;       // log2 of the cell side, at least 1
    std::uint8_t nchild;  // non-null children
    Ref down;
    std::array<Ref, kFanout> child;
  };
  // A leaf is just its point; its level sits in a side table of Mem and its `down` is not stored.
  struct Leaf {
    Point<D> corner;
  };
  static constexpr std::size_t kLeafBytes = sizeof(Leaf);
  static constexpr bool kRelayoutAfterBuild = RelayoutAfterBuild;

  // What for_each_node hands out: untraced, for dumps and tests.
  struct NodeView {
    Ref id;
    Point<D> corner;
    int k, level, nchild;
    bool leaf;
    std::uint64_t addr;  // where the node is, for layout experiments
    Ref parent, down;    // parent is never stored: always kNil
    std::array<Ref, kFanout> child;
    bool dead = false;  // a leaf marked dead (tombstone trees only)
    Point<D> raw_corner() const { return corner; }
    std::uint8_t raw_k() const { return static_cast<std::uint8_t>(k); }
    std::uint8_t raw_level() const { return static_cast<std::uint8_t>(level); }
    std::uint16_t raw_nchild() const { return static_cast<std::uint16_t>(nchild); }
    std::uint32_t raw_id() const { return id; }
    bool raw_leaf() const { return leaf; }
    bool raw_dead() const { return dead; }
  };

  Compact32Impl(NodeAllocator&, Tracer& tracer, std::uint64_t seed = 1) : mem_(tracer), tr_(&tracer), rng_(seed) {
    roots_.push_back(mem_.new_node(Point<D>{}, kCoordBits, 0));
  }

  std::size_t size() const { return size_; }  // live points
  // Tombstone trees: dead level-0 leaves still stored, and the rebuild policy. A negative fraction never rebuilds; the
  // tree is rebuilt from its live points after an erase leaves more than `frac` of its level-0 leaves dead (and at
  // least min_dead of them, so a tiny tree is not rebuilt on every erase).
  std::size_t dead_count() const { return ndead_; }
  std::size_t auto_rebuilds() const { return auto_rebuilds_; }
  void set_rebuild_threshold(double frac, std::size_t min_dead = 16) {
    rebuild_dead_ = frac;
    min_dead_ = min_dead;
  }
  double rebuild_threshold() const { return rebuild_dead_; }
  int levels() const { return static_cast<int>(roots_.size()); }
  std::size_t node_count() const { return mem_.nodes(); }
  const std::vector<Ref>& roots() const { return roots_; }

  // Locates p on every level and checks the level-0 leaf; a dead leaf (tombstone trees) counts as absent.
  bool contains(const Point<D>& p) {
    tr_->begin(Op::Locate);
    Ref path[kMaxLevels];
    locate_all(p, p, path, nullptr);
    const Ref l = leaf_of(path[0], p);
    bool found = l != kNil && !is_dead(l);
    tr_->end();
    return found;
  }

  // Tombstone trees: inserting a point whose dead leaf is still stored just clears the mark. Otherwise as
  // SkipQuadtree::insert, except that `w` (the walk) is kept so insert_at finds the one-level-down copy of a new cell
  // without a parent link.
  bool insert(const Point<D>& p) {
    tr_->begin(Op::Insert);
    Ref path[kMaxLevels];
    Walk w;
    locate_all(p, p, path, &w);
    if (const Ref old = leaf_of(path[0], p); old != kNil) {
      if constexpr (Tombstone) {
        if (is_dead(old)) {  // the leaf is still there: clear the mark. The point keeps the height it had.
          mem_.set_child(path[0], quadrant(p, mem_.known(path[0]).k), old & ~kDead);
          --ndead_;
          ++size_;
          note_insert(p);
          tr_->end();
          return true;
        }
      }
      tr_->end();
      return false;
    }
    int h = random_height();
    while (levels() <= h) {
      Ref r = mem_.new_node(Point<D>{}, kCoordBits, levels());
      mem_.init_down(r, roots_.back());
      path[levels()] = r;
      w.cell[levels()][0] = r;
      w.len[levels()] = 1;
      roots_.push_back(r);
    }
    Ref made = kNil;  // the cell this insert created at the level below, if any
    for (int lvl = 0; lvl <= h; ++lvl) insert_at(path[lvl], p, lvl, w, made);
    ++size_;
    note_insert(p);
    tr_->end();
    return true;
  }

  // Tombstone trees: sets the dead mark in the parent's child slot (one 4-byte write) and may trigger a rebuild.
  // Other trees unlink the leaf on every level, top down, and splice out a cell left with one child.
  bool erase(const Point<D>& p) {
    tr_->begin(Op::Erase);
    Ref path[kMaxLevels];
    Walk w;
    locate_all(p, p, path, &w);
    if constexpr (Tombstone) {
      const Ref l = leaf_of(path[0], p);
      if (l == kNil || is_dead(l)) {
        tr_->end();
        return false;
      }
      mem_.set_child(path[0], quadrant(p, mem_.known(path[0]).k), l | kDead);
      ++ndead_;
      --size_;
      note_erase(p);
      tr_->end();
      maybe_rebuild();
      return true;
    }
    if (leaf_of(path[0], p) == kNil) {
      tr_->end();
      return false;
    }
    // Top down, so no `down` link ever refers to a freed node.
    for (int lvl = levels() - 1; lvl >= 0; --lvl) {
      Ref n = path[lvl];
      Ref c = leaf_of(n, p);
      if (c == kNil) continue;
      mem_.set_child(n, quadrant(p, mem_.known(n).k), kNil);
      mem_.add_nchild(n, -1);
      mem_.free_node(c);
      if (mem_.known(n).nchild == 1 && n != roots_[static_cast<std::size_t>(lvl)]) splice(n, lvl, w);
    }
    while (levels() > 1 && mem_.head(roots_.back()).nchild == 0) {
      mem_.free_node(roots_.back());
      roots_.pop_back();
    }
    --size_;
    note_erase(p);
    tr_->end();
    return true;
  }

  // As SkipQuadtree::approx_range.
  std::size_t approx_range(const Box<D>& r, double eps, std::vector<Point<D>>* out = nullptr) {
    tr_->begin(Op::Range);
    std::size_t count = 0;
    std::int64_t side = 0;
    for (int d = 0; d < D; ++d) side = std::max(side, r.hi[d] - r.lo[d] + 1);
    auto margin = static_cast<std::int64_t>(eps * static_cast<double>(side));
    Box<D> outer = r;
    Point<D> a, b;
    bool empty = false;
    for (int d = 0; d < D; ++d) {
      outer.lo[d] -= margin;
      outer.hi[d] += margin;
      std::int64_t lo = std::max<std::int64_t>(r.lo[d], 0), hi = std::min(r.hi[d], kCoordMax);
      if (lo > hi) empty = true;
      a[d] = static_cast<Coord>(lo);
      b[d] = static_cast<Coord>(hi);
    }
    if (!empty) {
      Ref path[kMaxLevels];
      locate_all(a, b, path, nullptr);
      range_visit(path[0], r, outer, count, out);
    }
    tr_->end();
    return count;
  }

  // As SkipQuadtree::approx_range_ball.
  std::size_t approx_range_ball(const Point<D>& c, double r, double eps, std::vector<Point<D>>* out = nullptr) {
    tr_->begin(Op::Range);
    std::size_t count = 0;
    Point<D> a, b;
    bool empty = !(r >= 0);
    for (int d = 0; d < D && !empty; ++d) {
      const double lo = std::ceil(static_cast<double>(c[d]) - r), hi = std::floor(static_cast<double>(c[d]) + r);
      const double clo = std::max(lo, 0.0), chi = std::min(hi, static_cast<double>(kCoordMax));
      if (clo > chi) empty = true;
      a[d] = static_cast<Coord>(clo);
      b[d] = static_cast<Coord>(chi);
    }
    if (!empty) {
      const double grown = (1 + eps) * r;
      Ref path[kMaxLevels];
      locate_all(a, b, path, nullptr);
      ball_visit(path[0], Ball{c, r * r, grown * grown}, count, out);
    }
    tr_->end();
    return count;
  }

  // As SkipQuadtree::approx_range_ball_critical. A leaf is read only where it can be reported: on level 0, under a
  // critical square.
  std::size_t approx_range_ball_critical(const Point<D>& c, double r, double eps, std::vector<Point<D>>* out = nullptr,
                                         std::vector<std::pair<Point<D>, int>>* critical = nullptr) {
    tr_->begin(Op::Range);
    std::size_t count = 0;
    if (size_ > 0 && r >= 0) {
      const double grown = (1 + eps) * r;
      const Ball ball{c, r * r, grown * grown};
      const Ref root = roots_.back();
      const auto hr = mem_.head(root);
      const Box<D> rb = cell_box(hr.corner, hr.k);
      if (dist2(c, rb) <= ball.r2) {
        if (far_dist2(c, rb) <= ball.outer2) {
          report_all(roots_[0], count, out);  // the whole domain lies inside the grown ball
        } else {
          std::vector<Ref> green, red, start;
          std::unordered_set<Ref> init_red, seen;
          find_critical(root, levels() - 1, ball, init_red, seen, green, red, count, out, critical);
          for (int lvl = levels() - 2; lvl >= 0; --lvl) {
            start.clear();
            init_red.clear();
            seen.clear();
            for (Ref g : green) {
              const Ref d = mem_.down(g);
              mem_.head(d);
              start.push_back(d);
            }
            for (Ref x : red) init_red.insert(mem_.down(x));
            green.clear();
            red.clear();
            for (Ref g : start) find_critical(g, lvl, ball, init_red, seen, green, red, count, out, critical);
          }
        }
      }
    }
    tr_->end();
    return count;
  }

  // As SkipQuadtree::approx_nn.
  std::optional<Point<D>> approx_nn(const Point<D>& q, double eps) {
    tr_->begin(Op::NN);
    if (size_ == 0) {
      tr_->end();
      return std::nullopt;
    }
    Ref path[kMaxLevels];
    locate_all(q, q, path, nullptr);
    Ref s = path[0];
    Point<D> best{};
    double best2 = std::numeric_limits<double>::infinity();
    for (;;) {
      Ref next = kNil;
      for (int i = 0; i < kFanout && next == kNil; ++i) {
        const Ref c = mem_.child(s, i);
        if (!is_dead(c)) next = c;
      }
      if (next == kNil) break;  // tombstone trees only: nothing live here, the search below finds the nearest
      if (is_leaf(next)) {
        best = mem_.corner(next);
        best2 = dist2(q, best);
        break;
      }
      mem_.head(next);
      s = next;
    }
    const double f = (1 + eps) * (1 + eps);

    using Item = std::pair<double, Ref>;
    std::priority_queue<Item, std::vector<Item>, std::greater<Item>> pq;
    pq.push({0.0, roots_[0]});
    while (!pq.empty()) {
      auto [d2, n] = pq.top();
      pq.pop();
      if (d2 * f >= best2) break;
      for (int i = 0; i < kFanout; ++i) {
        Ref c = mem_.child(n, i);
        if (c == kNil) continue;
        if (is_leaf(c)) {
          if (is_dead(c)) continue;
          Point<D> pt = mem_.corner(c);
          double dd = dist2(q, pt);
          if (dd < best2) {
            best2 = dd;
            best = pt;
          }
        } else {
          const auto h = mem_.head(c);
          double dd = dist2(q, cell_box(h.corner, h.k));
          if (dd * f < best2) pq.push({dd, c});
        }
      }
    }
    tr_->end();
    return best;
  }

  // {max depth, mean depth} of the level-0 leaves, the root being depth 0. Untraced.
  std::pair<std::size_t, double> depth0() const {
    std::size_t leaves = 0, sum = 0, mx = 0;
    std::vector<std::pair<Ref, std::size_t>> stack{{roots_[0], 0}};
    while (!stack.empty()) {
      auto [r, depth] = stack.back();
      stack.pop_back();
      if (is_leaf(r)) {
        if (is_dead(r)) continue;
        ++leaves;
        sum += depth;
        mx = std::max(mx, depth);
        continue;
      }
      for (Ref c : mem_.node(r).child)
        if (c != kNil) stack.push_back({c, depth + 1});
    }
    return {mx, leaves ? static_cast<double>(sum) / static_cast<double>(leaves) : 0.0};
  }

  // Untraced traversal for dumps and tests. f(const NodeView&).
  template <class F>
  void for_each_node(F&& f) const {
    std::vector<Ref> stack(roots_.begin(), roots_.end());
    while (!stack.empty()) {
      Ref r = stack.back();
      stack.pop_back();
      f(view(r));
      if (!is_leaf(r))
        for (Ref c : mem_.node(r).child)
          if (c != kNil) stack.push_back(c);
    }
  }

  // Re-places every node in tower order: the level-0 nodes in depth-first order, each directly followed by its copies
  // on the higher levels (an internal node's copies are found by following `down`; a leaf's by its point). Untraced,
  // and it changes only where the nodes are, not the tree.
  void relayout() {
    std::vector<Ref> base;  // level-0 nodes, depth first, children in slot order
    std::vector<Ref> stack{roots_[0]};
    while (!stack.empty()) {
      Ref r = strip(stack.back());
      stack.pop_back();
      base.push_back(r);
      if (!is_leaf(r))
        for (int q = kFanout; q-- > 0;)
          if (Ref c = mem_.node(r).child[static_cast<std::size_t>(q)]; c != kNil) stack.push_back(c);
    }
    std::map<Point<D>, Ref> leaf0;
    for (Ref r : base)
      if (is_leaf(r)) leaf0[mem_.leaf(r).corner] = r;
    std::unordered_map<Ref, std::vector<Ref>> tower;  // level-0 node -> its copies, lowest level first
    for (std::size_t lvl = 1; lvl < roots_.size(); ++lvl) {
      std::vector<Ref> nodes{roots_[lvl]};
      for (std::size_t i = 0; i < nodes.size(); ++i) {
        Ref r = nodes[i];
        if (is_leaf(r)) {
          tower[leaf0.at(mem_.leaf(r).corner)].push_back(r);
          continue;
        }
        Ref b = r;
        while (mem_.node(b).down != kNil) b = mem_.node(b).down;
        tower[b].push_back(r);
        for (Ref c : mem_.node(r).child)
          if (c != kNil) nodes.push_back(c);
      }
    }
    std::vector<Ref> inodes, lnodes;
    auto emit = [&](Ref r) { (is_leaf(r) ? lnodes : inodes).push_back(r); };
    for (Ref b : base) {
      emit(b);
      if (auto it = tower.find(b); it != tower.end())
        for (Ref r : it->second) emit(r);
    }
    std::vector<Ref> imap, lmap;
    mem_.adopt(inodes, lnodes, imap, lmap);
    for (Ref& r : roots_) r = imap[r];
  }

  // Builds the whole tree from `pts` in one pass, already in tower order, instead of inserting the points one by one
  // and calling relayout(). The tree must be empty. Points get their heights from the same random sequence as
  // insert(), in input order, so for distinct points the result is the tree that inserting them in this order and
  // then calling relayout() gives, node for node (the tests check this); duplicates are dropped. Steps: sort the
  // points in Morton order; for each level build its compressed quadtree from the sorted points that reach it
  // (a node is the smallest cell containing a run of points; the run splits into quadrants by binary search); link
  // each node to its copy one level down by walking the two levels' preorders together; place the nodes in tower
  // order. Time O(n log n) for the sort, then O(n) expected. Untraced.
  void bulk_build(const std::vector<Point<D>>& pts) {
    assert(size_ == 0 && "bulk_build needs an empty tree");
    const std::size_t total_in = pts.size();
    if (total_in == 0) return;
    std::vector<std::uint32_t> order(total_in);
    for (std::size_t i = 0; i < total_in; ++i) order[i] = static_cast<std::uint32_t>(i);
    if constexpr (D == 2) {
      std::vector<std::pair<std::uint64_t, std::uint32_t>> keyed(total_in);
      for (std::size_t i = 0; i < total_in; ++i) keyed[i] = {morton(pts[i]), order[i]};
      std::sort(keyed.begin(), keyed.end());
      for (std::size_t i = 0; i < total_in; ++i) order[i] = keyed[i].second;
    } else {
      std::sort(order.begin(), order.end(), [&](std::uint32_t a, std::uint32_t b) {
        const int k = enclosing_k(pts[a], pts[b]);
        if (k == 0) return a < b;
        return quadrant(pts[a], k) < quadrant(pts[b], k);
      });
    }
    // Keep the first of each run of equal points (the ties are ordered by input position), and draw the heights in
    // input order for the kept points only, as inserting them one by one would.
    std::vector<char> keep(total_in, 0);
    for (std::size_t g = 0; g < total_in; ++g) keep[order[g]] = g == 0 || !(pts[order[g - 1]] == pts[order[g]]);
    std::vector<int> height(total_in, 0);
    for (std::size_t i = 0; i < total_in; ++i)
      if (keep[i]) height[i] = random_height();
    std::vector<Point<D>> P;  // distinct points in Morton order
    std::vector<int> H;
    for (std::uint32_t i : order) {
      if (!keep[i]) continue;
      P.push_back(pts[i]);
      H.push_back(height[i]);
    }
    const std::size_t m = P.size();
    const int nlev = *std::max_element(H.begin(), H.end()) + 1;

    // sel[L]: the points that reach level L, as positions in P, in order.
    std::vector<std::vector<std::uint32_t>> sel(static_cast<std::size_t>(nlev));
    sel[0].resize(m);
    for (std::size_t g = 0; g < m; ++g) sel[0][g] = static_cast<std::uint32_t>(g);
    for (int L = 1; L < nlev; ++L)
      for (std::uint32_t g : sel[static_cast<std::size_t>(L - 1)])
        if (H[g] >= L) sel[static_cast<std::size_t>(L)].push_back(g);

    struct TNode {
      Point<D> corner;
      int k;
      int nchild;
      std::uint32_t down;
      std::array<Ref, kFanout> child;
    };
    std::vector<std::vector<TNode>> nodes(static_cast<std::size_t>(nlev));
    // The compressed quadtree of one level; a node's cell is the smallest one containing its run [lo, hi) of points.
    auto make = [&](auto&& self, std::vector<TNode>& out, const std::vector<std::uint32_t>& sl, std::size_t lo,
                    std::size_t hi) -> Ref {
      if (hi - lo == 1) return static_cast<Ref>(lo) | kLeafBit;
      const int k = enclosing_k(P[sl[lo]], P[sl[hi - 1]]);
      const std::size_t id = out.size();
      TNode t{align(P[sl[lo]], k), k, 0, kNil, {}};
      t.child.fill(kNil);
      out.push_back(t);
      for (std::size_t a = lo; a < hi;) {
        const int q = quadrant(P[sl[a]], k);
        const auto end = std::partition_point(sl.begin() + static_cast<std::ptrdiff_t>(a),
                                              sl.begin() + static_cast<std::ptrdiff_t>(hi),
                                              [&](std::uint32_t g) { return quadrant(P[g], k) == q; });
        const std::size_t b = static_cast<std::size_t>(end - sl.begin());
        const Ref c = self(self, out, sl, a, b);
        out[id].child[static_cast<std::size_t>(q)] = c;
        ++out[id].nchild;
        a = b;
      }
      return static_cast<Ref>(id);
    };
    for (int L = 0; L < nlev; ++L) {
      auto& out = nodes[static_cast<std::size_t>(L)];
      const auto& sl = sel[static_cast<std::size_t>(L)];
      TNode root{Point<D>{}, kCoordBits, 0, kNil, {}};  // the root is the whole domain, whatever it holds
      root.child.fill(kNil);
      out.push_back(root);
      for (std::size_t a = 0; a < sl.size();) {
        const int q = quadrant(P[sl[a]], kCoordBits);
        const auto end = std::partition_point(sl.begin() + static_cast<std::ptrdiff_t>(a), sl.end(),
                                              [&](std::uint32_t g) { return quadrant(P[g], kCoordBits) == q; });
        const std::size_t b = static_cast<std::size_t>(end - sl.begin());
        const Ref c = make(make, out, sl, a, b);
        out[0].child[static_cast<std::size_t>(q)] = c;
        ++out[0].nchild;
        a = b;
      }
    }
    // down links: a cell of level L is also a cell of level L - 1, and both levels list their cells in preorder.
    std::vector<std::vector<std::uint32_t>> up(static_cast<std::size_t>(nlev));
    for (int L = 0; L + 1 < nlev; ++L)
      up[static_cast<std::size_t>(L)].assign(nodes[static_cast<std::size_t>(L)].size(), kNil);
    for (int L = 1; L < nlev; ++L) {
      auto& hi = nodes[static_cast<std::size_t>(L)];
      const auto& lo = nodes[static_cast<std::size_t>(L - 1)];
      std::size_t j = 0;
      for (std::size_t i = 0; i < hi.size(); ++i) {
        while (!(lo[j].k == hi[i].k && lo[j].corner == hi[i].corner)) ++j;
        hi[i].down = static_cast<std::uint32_t>(j);
        up[static_cast<std::size_t>(L - 1)][j] = static_cast<std::uint32_t>(i);
      }
    }
    // Tower order: each level-0 node, then its copies up the levels; internal nodes and leaves in separate pools.
    std::vector<std::vector<Ref>> final_i(static_cast<std::size_t>(nlev)), final_l(static_cast<std::size_t>(nlev));
    for (int L = 0; L < nlev; ++L) {
      final_i[static_cast<std::size_t>(L)].assign(nodes[static_cast<std::size_t>(L)].size(), kNil);
      final_l[static_cast<std::size_t>(L)].assign(sel[static_cast<std::size_t>(L)].size(), kNil);
    }
    std::vector<std::pair<int, std::uint32_t>> iorder, lorder;  // (level, index in that level)
    for (std::uint32_t b = 0; b < nodes[0].size(); ++b) {
      int L = 0;
      std::uint32_t idx = b;
      for (;;) {
        final_i[static_cast<std::size_t>(L)][idx] = static_cast<Ref>(iorder.size());
        iorder.push_back({L, idx});
        if (L + 1 >= nlev || up[static_cast<std::size_t>(L)][idx] == kNil) break;
        idx = up[static_cast<std::size_t>(L)][idx];
        ++L;
      }
    }
    std::vector<std::uint32_t> cursor(static_cast<std::size_t>(nlev), 0);
    for (std::uint32_t g = 0; g < m; ++g)
      for (int L = 0; L <= H[g]; ++L) {
        const std::uint32_t rank = L == 0 ? g : cursor[static_cast<std::size_t>(L)]++;
        final_l[static_cast<std::size_t>(L)][rank] = static_cast<Ref>(lorder.size()) | kLeafBit;
        lorder.push_back({L, rank});
      }
    std::vector<Node> ni(iorder.size());
    std::vector<std::uint8_t> nl(iorder.size());
    for (std::size_t i = 0; i < iorder.size(); ++i) {
      const auto [L, idx] = iorder[i];
      const TNode& t = nodes[static_cast<std::size_t>(L)][idx];
      Node& x = ni[i];
      x.corner = t.corner;
      x.k = static_cast<std::uint8_t>(t.k);
      x.nchild = static_cast<std::uint8_t>(t.nchild);
      x.down = L == 0 ? kNil : final_i[static_cast<std::size_t>(L - 1)][t.down];
      for (std::size_t q = 0; q < kFanout; ++q) {
        const Ref c = t.child[q];
        x.child[q] = c == kNil    ? kNil
                     : is_leaf(c) ? final_l[static_cast<std::size_t>(L)][c & ~kLeafBit]
                                  : final_i[static_cast<std::size_t>(L)][c];
      }
      nl[i] = static_cast<std::uint8_t>(L);
    }
    std::vector<Leaf> li(lorder.size());
    std::vector<std::uint8_t> ll(lorder.size());
    for (std::size_t i = 0; i < lorder.size(); ++i) {
      const auto [L, rank] = lorder[i];
      li[i].corner = P[sel[static_cast<std::size_t>(L)][rank]];
      ll[i] = static_cast<std::uint8_t>(L);
    }
    mem_.load(ni, nl, li, ll);
    roots_.assign(static_cast<std::size_t>(nlev), kNil);
    for (int L = 0; L < nlev; ++L) roots_[static_cast<std::size_t>(L)] = final_i[static_cast<std::size_t>(L)][0];
    size_ = m;
    if constexpr (kScan) {
      drop_scan();
      if (overlay_) {
        scan_pts_ = P;
        scan_keys_.resize(m);
        for (std::size_t g = 0; g < m; ++g) scan_keys_[g] = morton(P[g]);
        // How many cells of each level hold a point: two neighbouring keys are in different cells of level k exactly
        // when their xor has more than 2k bits, so one pass over the sorted keys counts them all.
        std::array<std::size_t, 2 * kCoordBits + 2> longer{};  // longer[b]: neighbours whose xor has at least b bits
        for (std::size_t g = 1; g < m; ++g)
          ++longer[static_cast<std::size_t>(std::bit_width(scan_keys_[g - 1] ^ scan_keys_[g]))];
        for (int b = 2 * kCoordBits - 1; b >= 0; --b)
          longer[static_cast<std::size_t>(b)] += longer[static_cast<std::size_t>(b) + 1];
        for (int k = 0; k <= kCoordBits; ++k)
          scan_occ_[static_cast<std::size_t>(k)] = 1 + longer[static_cast<std::size_t>(2 * k + 1)];
      }
    }
  }

  // Turns the whole-cell shortcut (report_all answering a cell from the Morton-sorted arrays) on or off; on by default.
  // Off, bulk_build and rebuild() do not make the arrays, so report_all always walks the nodes, and the tree is the
  // same as without the shortcut ever having existed (no extra memory, no overlay upkeep). Turning it off drops the
  // arrays at once; turning it on takes effect at the next bulk_build or rebuild(). No effect for D != 2 or traced
  // trees, which never have the shortcut.
  // This is the same switch as set_overlay(): the whole-cell shortcut and the update overlay both live on the arrays.
  void set_shortcut(bool on) {
    overlay_ = on;
    if (!on) drop_scan();
  }
  bool shortcut() const { return overlay_; }
  void set_overlay(bool on) { set_shortcut(on); }
  bool overlay() const { return overlay_; }

  // The stored points, in Morton order. Untraced.
  std::vector<Point<D>> points() const {
    std::vector<Point<D>> out;
    out.reserve(size_);
    std::vector<Ref> stack{roots_[0]};
    while (!stack.empty()) {
      const Ref r = stack.back();
      stack.pop_back();
      if (is_leaf(r)) {
        if (!is_dead(r)) out.push_back(mem_.leaf(r).corner);
        continue;
      }
      const Node& n = mem_.node(r);
      for (int q = kFanout; q-- > 0;)
        if (n.child[static_cast<std::size_t>(q)] != kNil) stack.push_back(n.child[static_cast<std::size_t>(q)]);
    }
    return out;
  }

  // Throws the tree away and builds it again from its points with bulk_build, which also draws fresh heights. The
  // alternative to relayout(): the same layout, from the point set instead of from the old nodes. Untraced.
  void rebuild() {
    const std::vector<Point<D>> pts = points();
    Node root{};
    root.k = static_cast<std::uint8_t>(kCoordBits);
    root.down = kNil;
    root.child.fill(kNil);
    mem_.load({root}, {0}, {}, {});
    roots_.assign(1, 0);
    size_ = 0;
    ndead_ = 0;
    bulk_build(pts);
  }

  // Untraced structural check, as SkipQuadtree::check_invariants. A leaf has no `down` to check; parents are not
  // stored, so the check walks from the roots instead.
  bool check_invariants(std::string* err = nullptr) const {
    auto fail = [&](const char* msg) {
      if (err) *err = msg;
      return false;
    };
    std::size_t leaves0 = 0, dead0 = 0, total = 0;
    for (int lvl = 0; lvl < levels(); ++lvl) {
      const Ref r = roots_[static_cast<std::size_t>(lvl)];
      const Node& rn = mem_.node(r);
      if (rn.k != kCoordBits) return fail("root is not the whole domain");
      if (lvl > 0 && rn.down != roots_[static_cast<std::size_t>(lvl - 1)]) return fail("root down link");
      std::vector<Ref> stack{r};
      while (!stack.empty()) {
        const Ref n = stack.back();
        stack.pop_back();
        ++total;
        const NodeView v = view(n);
        if (v.level != lvl) return fail("level field");
        if (v.leaf) {
          if (lvl == 0) {
            ++leaves0;
            dead0 += v.dead;
          } else if (v.dead) {
            return fail("dead mark above level 0");
          }
          continue;
        }
        const Node& nn = mem_.node(n);
        if (lvl == 0 ? nn.down != kNil : nn.down == kNil) return fail("down link presence");
        if (nn.down != kNil) {
          const NodeView d = view(nn.down);
          if (d.leaf || d.corner != v.corner || d.k != v.k || d.level != lvl - 1) return fail("down link target");
        }
        int cnt = 0;
        for (int q = 0; q < kFanout; ++q) {
          const Ref c = nn.child[static_cast<std::size_t>(q)];
          if (c == kNil) continue;
          ++cnt;
          const NodeView cv = view(c);
          if (cv.k >= nn.k) return fail("child not smaller than parent");
          if (!cell_contains(nn.corner, nn.k, cv.corner) || quadrant(cv.corner, nn.k) != q)
            return fail("child in wrong quadrant");
          stack.push_back(c);
        }
        if (cnt != nn.nchild) return fail("nchild count");
        if (n != r && cnt < 2) return fail("uncompressed node");
      }
    }
    if (dead0 != ndead_) return fail("dead count mismatch");
    if (leaves0 != size_ + ndead_) return fail("size mismatch");
    if (total != mem_.nodes()) return fail("node count mismatch");
    return true;
  }

 private:
  // The cells locate_all visited at each level, from the one it entered the level at down to path[level]. Only
  // insert and erase ask for it.
  struct Walk {
    Ref cell[kMaxLevels][kMaxLevels + 1];
    int len[kMaxLevels];
  };

  // --- traced field access -------------------------------------------------
  // The only code that reads or writes node fields during an operation. Each method reports what it touches.
  class Mem {
   public:
    struct View {
      Point<D> corner;
      int k;
      int nchild;
    };

    explicit Mem(Tracer& tracer) : tr_(&tracer) {}

    // Untraced access for the dumps and the invariant check.
    Node& node(Ref r) const { return *nodes_.at(r); }
    Leaf& leaf(Ref r) const { return *leaves_.at(r & kIndex); }
    int level(Ref r) const { return is_leaf(r) ? leaf_level_[r & kIndex] : node_level_[r]; }

    // A node's cell: everything before `down` for an internal node, the point for a leaf.
    View head(Ref r) const {
      if (is_leaf(r)) {
        rd(r, leaf(r), 0, sizeof(Point<D>));
        return {leaf(r).corner, 0, 0};
      }
      const Node& n = node(r);
      rd(r, n, 0, offsetof(Node, down));
      return {n.corner, n.k, n.nchild};
    }
    // The head of a node whose head this operation has already read. Untraced.
    View known(Ref r) const {
      if (is_leaf(r)) return {leaf(r).corner, 0, 0};
      const Node& n = node(r);
      return {n.corner, n.k, n.nchild};
    }
    // A leaf's point.
    Point<D> corner(Ref r) const {
      rd(r, leaf(r), 0, sizeof(Point<D>));
      return leaf(r).corner;
    }

    Ref child(Ref n, int q) const {
      const Node& x = node(n);
      rd(n, x, offsetof(Node, child) + static_cast<std::size_t>(q) * sizeof(Ref), sizeof(Ref));
      return x.child[static_cast<std::size_t>(q)];
    }
    void set_child(Ref n, int q, Ref c) {
      Node& x = node(n);
      wr(n, x, offsetof(Node, child) + static_cast<std::size_t>(q) * sizeof(Ref), sizeof(Ref));
      x.child[static_cast<std::size_t>(q)] = c;
    }
    Ref down(Ref n) const {
      rd(n, node(n), offsetof(Node, down), sizeof(Ref));
      return node(n).down;
    }
    // One 2-byte write at k and nchild.
    void add_nchild(Ref n, int delta) {
      Node& x = node(n);
      wr(n, x, offsetof(Node, k), 2);
      x.nchild = static_cast<std::uint8_t>(x.nchild + delta);
    }

    // A new node is reported by its Alloc event, which covers all its bytes, so setting up a node that was just
    // created is not traced.
    void init_down(Ref fresh, Ref d) { node(fresh).down = d; }
    void init_child(Ref fresh, int q, Ref c) {
      Node& x = node(fresh);
      x.child[static_cast<std::size_t>(q)] = c;
      ++x.nchild;
    }

    Ref new_node(const Point<D>& corner, int k, int level) {
      Ref r = nodes_.alloc();
      Node* n = new (nodes_.at(r)) Node{};
      n->corner = corner;
      n->k = static_cast<std::uint8_t>(k);
      n->down = kNil;
      n->child.fill(kNil);
      if (node_level_.size() <= r) node_level_.resize(r + 1);
      node_level_[r] = static_cast<std::uint8_t>(level);
      ++count_;
      tr_->touch(n, sizeof(Node), r, static_cast<std::uint8_t>(level), Access::Alloc);
      return r;
    }
    Ref new_leaf(const Point<D>& corner, int level) {
      Ref r = leaves_.alloc() | kLeafBit;
      Leaf* l = new (leaves_.at(r & ~kLeafBit)) Leaf{};
      l->corner = corner;
      std::size_t i = r & ~kLeafBit;
      if (leaf_level_.size() <= i) leaf_level_.resize(i + 1);
      leaf_level_[i] = static_cast<std::uint8_t>(level);
      ++count_;
      tr_->touch(l, sizeof(Leaf), r, static_cast<std::uint8_t>(level), Access::Alloc);
      return r;
    }
    void free_node(Ref r) {
      if (is_leaf(r)) {
        tr_->touch(&leaf(r), sizeof(Leaf), r, static_cast<std::uint8_t>(level(r)), Access::Free);
        leaves_.free(r & kIndex);
      } else {
        tr_->touch(&node(r), sizeof(Node), r, static_cast<std::uint8_t>(level(r)), Access::Free);
        nodes_.free(r);
      }
      --count_;
    }

    std::size_t nodes() const { return count_; }

    // Moves every node into fresh pools in the given order (old refs; internal nodes and leaves each in their own
    // pool) and rewrites the links. Returns the old-to-new maps, indexed by the old pool index. Untraced.
    void adopt(const std::vector<Ref>& inodes, const std::vector<Ref>& lnodes, std::vector<Ref>& imap,
               std::vector<Ref>& lmap) {
      compact_detail::Pool<Node> np;
      compact_detail::Pool<Leaf> nl;
      std::vector<std::uint8_t> nnl, nll;
      imap.assign(node_level_.size(), kNil);
      lmap.assign(leaf_level_.size(), kNil);
      for (Ref old : inodes) {
        Ref r = np.alloc();
        *np.at(r) = node(old);
        if (nnl.size() <= r) nnl.resize(r + 1);
        nnl[r] = node_level_[old];
        imap[old] = r;
      }
      for (Ref old : lnodes) {
        Ref r = nl.alloc();
        *nl.at(r) = leaf(old);
        if (nll.size() <= r) nll.resize(r + 1);
        nll[r] = leaf_level_[old & kIndex];
        lmap[old & kIndex] = r;
      }
      auto remap = [&](Ref r) {
        if (r == kNil) return kNil;
        return is_leaf(r) ? (lmap[r & kIndex] | kLeafBit | (r & kDead)) : imap[r];
      };
      for (Ref old : inodes) {
        Node& n = *np.at(imap[old]);
        n.down = remap(n.down);
        for (Ref& c : n.child) c = remap(c);
      }
      nodes_.swap(np);
      leaves_.swap(nl);
      node_level_.swap(nnl);
      leaf_level_.swap(nll);
    }

    // Replaces every node with the given ones, which land at pool index 0, 1, 2, ... in the order given. Untraced.
    void load(const std::vector<Node>& ni, const std::vector<std::uint8_t>& nl, const std::vector<Leaf>& li,
              const std::vector<std::uint8_t>& ll) {
      compact_detail::Pool<Node> np;
      compact_detail::Pool<Leaf> lp;
      for (const Node& x : ni) *np.at(np.alloc()) = x;
      for (const Leaf& x : li) *lp.at(lp.alloc()) = x;
      nodes_.swap(np);
      leaves_.swap(lp);
      node_level_ = nl;
      leaf_level_ = ll;
      count_ = ni.size() + li.size();
    }

   private:
    template <class T>
    void rd(Ref r, const T& obj, std::size_t off, std::size_t bytes) const {
      tr_->touch(reinterpret_cast<const char*>(&obj) + off, static_cast<std::uint32_t>(bytes), strip(r),
                 static_cast<std::uint8_t>(level(r)), Access::Read);
    }
    template <class T>
    void wr(Ref r, const T& obj, std::size_t off, std::size_t bytes) const {
      tr_->touch(reinterpret_cast<const char*>(&obj) + off, static_cast<std::uint32_t>(bytes), strip(r),
                 static_cast<std::uint8_t>(level(r)), Access::Write);
    }

    Tracer* tr_;
    compact_detail::Pool<Node> nodes_;
    compact_detail::Pool<Leaf> leaves_;
    std::vector<std::uint8_t> node_level_, leaf_level_;  // tracing and checks only
    std::size_t count_ = 0;
  };

  NodeView view(Ref r) const {
    if (is_leaf(r)) {
      const Leaf& l = mem_.leaf(r);
      NodeView v{strip(r), l.corner, 0, mem_.level(r), 0, true, reinterpret_cast<std::uint64_t>(&l), kNil, kNil, {}};
      v.child.fill(kNil);
      v.dead = is_dead(r);
      return v;
    }
    const Node& n = mem_.node(r);
    NodeView v{r,    n.corner, n.k,    mem_.level(r), n.nchild, false, reinterpret_cast<std::uint64_t>(&n),
               kNil, n.down,   n.child};
    if constexpr (Tombstone)
      for (Ref& c : v.child) c = strip(c);
    return v;
  }

  // --- search ----------------------------------------------------------------
  // Deepest node reachable from n (within n's level) whose cell contains both a and b. n's head must already have
  // been read. A leaf child ends the walk without being loaded: its tag says it has no cell to enter. With a Walk,
  // every cell visited is recorded at `lvl`.
  Ref descend(Ref n, const Point<D>& a, const Point<D>& b, Walk* w, int lvl) const {
    if (w) {
      w->len[lvl] = 1;
      w->cell[lvl][0] = n;
    }
    for (;;) {
      const int k = mem_.known(n).k;
      int q = quadrant(a, k);
      if (q != quadrant(b, k)) return n;
      Ref c = mem_.child(n, q);
      if (c == kNil || is_leaf(c)) return n;
      const auto h = mem_.head(c);
      if (!cell_contains(h.corner, h.k, a) || !cell_contains(h.corner, h.k, b)) return n;
      n = c;
      if (w) w->cell[lvl][w->len[lvl]++] = n;
    }
  }

  // path[i] = smallest interesting cell of level i containing both a and b. Follows `down` between levels, as in
  // SkipQuadtree. With a Walk, also records every cell visited, which insert and erase use instead of parent links.
  void locate_all(const Point<D>& a, const Point<D>& b, Ref* path, Walk* w) const {
    Ref n = roots_.back();
    mem_.head(n);
    for (int lvl = levels() - 1;; --lvl) {
      n = descend(n, a, b, w, lvl);
      path[lvl] = n;
      if (lvl == 0) break;
      n = mem_.down(n);
      mem_.head(n);
    }
  }

  // The leaf holding p directly under n, or kNil.
  Ref leaf_of(Ref n, const Point<D>& p) const {
    Ref c = mem_.child(n, quadrant(p, mem_.known(n).k));
    if (c == kNil || !is_leaf(c)) return kNil;
    return mem_.corner(c) == p ? c : kNil;
  }

  // --- update ----------------------------------------------------------------
  // Heads before the first tails, capped at the top level, as in SkipQuadtree.
  int random_height() {
    int h = std::countr_one(rng_());
    return h < kMaxLevels - 1 ? h : kMaxLevels - 1;
  }

  // As SkipQuadtree::insert_at: n is the deepest stored cell of level lvl containing p. `made` comes in as the cell
  // this insert created at level lvl - 1 (kNil if none) and goes out as the cell created at level lvl.
  void insert_at(Ref n, const Point<D>& p, int lvl, const Walk& w, Ref& made) {
    const Ref made_below = made;
    made = kNil;
    int q = quadrant(p, mem_.known(n).k);
    Ref c = mem_.child(n, q);
    Ref leaf = mem_.new_leaf(p, lvl);
    if (c == kNil) {
      mem_.set_child(n, q, leaf);
      mem_.add_nchild(n, 1);
      return;
    }
    // The occupant c does not contain p (else descend would have entered it); m is the smallest cell holding both.
    const Point<D> c_corner = mem_.head(c).corner;
    int k = enclosing_k(c_corner, p);
    // The same cell one level down contains p and has side k. Either it was there before, so locate_all walked
    // through it, or this insert has just made it.
    Ref d = kNil;
    if (lvl > 0) {
      const int below = lvl - 1;
      for (int i = 0; i < w.len[below] && d == kNil; ++i)
        if (mem_.known(w.cell[below][i]).k == k) d = w.cell[below][i];
      if (d == kNil && made_below != kNil && mem_.known(made_below).k == k) d = made_below;
      assert(d != kNil);
    }
    Ref m = mem_.new_node(align(p, k), k, lvl);
    mem_.init_child(m, quadrant(c_corner, k), c);
    mem_.init_child(m, quadrant(p, k), leaf);
    mem_.set_child(n, q, m);  // replaces c, so n's child count is unchanged
    if (d != kNil) mem_.init_down(m, d);
    made = m;
  }

  // The parent of the non-root cell n of level lvl: the previous cell on the walk, or, when the walk entered the
  // level at n, found by descending from the root of the level.
  Ref parent_of(Ref n, int lvl, const Walk& w) const {
    const int len = w.len[lvl];
    if (len >= 2) return w.cell[lvl][len - 2];
    Ref cur = roots_[static_cast<std::size_t>(lvl)];
    mem_.head(cur);
    const Point<D> corner = mem_.known(n).corner;
    for (;;) {
      Ref c = mem_.child(cur, quadrant(corner, mem_.known(cur).k));
      if (c == n) return cur;
      assert(c != kNil && !is_leaf(c));
      mem_.head(c);
      cur = c;
    }
  }

  // Removes a non-root node left with a single child: the child takes its place under the parent (found by
  // parent_of, since nodes store no parent).
  void splice(Ref n, int lvl, const Walk& w) {
    Ref only = kNil;
    for (int i = 0; i < kFanout && only == kNil; ++i) only = mem_.child(n, i);
    Ref par = parent_of(n, lvl, w);
    const auto hp = mem_.head(par);
    mem_.set_child(par, quadrant(mem_.known(n).corner, hp.k), only);
    mem_.free_node(n);
  }

  // --- range -------------------------------------------------------------------
  void report(const Point<D>& pt, std::size_t& count, std::vector<Point<D>>* out) const {
    ++count;
    if (out) out->push_back(pt);
  }
  // The whole-cell shortcut (see report_all): a cell holding at least kScanMin points on average is answered from
  // the Morton-sorted arrays. Only for D == 2 and untraced trees, because the arrays are not part of the traced model.
  static constexpr std::size_t kScanMin = 8;
  static constexpr bool kScan = D == 2 && std::is_same_v<Tracer, NullTracer>;
  // Morton (Z-order) key of a 2D point: the bits of x go to the even positions and those of y to the odd ones.
  // Each `spread` step doubles the gaps between bits (16-bit halves, then bytes, nibbles, pairs, single bits;
  // the masks pick the bits that stay), so the key sorts points in quadtree preorder.
  static std::uint64_t morton(const Point<2>& p) {
    auto spread = [](std::uint64_t v) {
      v = (v | (v << 16)) & 0x0000ffff0000ffffULL;
      v = (v | (v << 8)) & 0x00ff00ff00ff00ffULL;
      v = (v | (v << 4)) & 0x0f0f0f0f0f0f0f0fULL;
      v = (v | (v << 2)) & 0x3333333333333333ULL;
      v = (v | (v << 1)) & 0x5555555555555555ULL;
      return v;
    };
    return spread(p[0]) | spread(p[1]) << 1;
  }
  // Forgets the sorted arrays and the update overlay; report_all then walks the nodes.
  void drop_scan() {
    if constexpr (kScan) {
      scan_keys_.clear();
      scan_pts_.clear();
      dead_.clear();
      add_keys_.clear();
      add_pts_.clear();
    }
  }
  // Updates after a build are kept beside the sorted arrays instead of dropping them: an erased array point goes into
  // `dead_` (its index, sorted), an inserted point into `add_keys_`/`add_pts_` (sorted by key). A point erased from
  // the arrays and inserted again just leaves `dead_`; a point inserted and erased again just leaves the additions.
  // When they hold more than size/64 entries (at least 256) the arrays are dropped; rebuild() makes them again.
  void note_insert(const Point<D>& p) {
    if constexpr (kScan) {
      if (scan_keys_.empty()) return;
      const std::uint64_t k = morton(p);
      const auto i =
          static_cast<std::uint32_t>(std::lower_bound(scan_keys_.begin(), scan_keys_.end(), k) - scan_keys_.begin());
      if (i < scan_keys_.size() && scan_keys_[i] == k) {
        dead_.erase(std::lower_bound(dead_.begin(), dead_.end(), i));
      } else {
        const auto j = std::lower_bound(add_keys_.begin(), add_keys_.end(), k) - add_keys_.begin();
        add_keys_.insert(add_keys_.begin() + j, k);
        add_pts_.insert(add_pts_.begin() + j, p);
      }
      check_overlay();
    }
  }
  void note_erase(const Point<D>& p) {
    if constexpr (kScan) {
      if (scan_keys_.empty()) return;
      const std::uint64_t k = morton(p);
      const auto i =
          static_cast<std::uint32_t>(std::lower_bound(scan_keys_.begin(), scan_keys_.end(), k) - scan_keys_.begin());
      if (i < scan_keys_.size() && scan_keys_[i] == k) {
        dead_.insert(std::lower_bound(dead_.begin(), dead_.end(), i), i);
      } else {
        const auto j = std::lower_bound(add_keys_.begin(), add_keys_.end(), k) - add_keys_.begin();
        add_keys_.erase(add_keys_.begin() + j);
        add_pts_.erase(add_pts_.begin() + j);
      }
      check_overlay();
    }
  }
  // Too many pending updates make the overlay slower than the walk it replaces, so the arrays are dropped.
  void check_overlay() {
    if (dead_.size() + add_keys_.size() > std::max<std::size_t>(256, size_ / 64)) drop_scan();
  }
  static_assert(kLeafBit == 0x80000000u && kNil == 0xffffffffu, "count_all and report_all test the top bit");
  // Number of live level-0 leaves under root, with no read of the leaves themselves (the tag in the reference says
  // leaf). Untraced counting of leaves is branch-free for the reason given at report_all.
  void count_all(Ref root, std::size_t& count) const {
    Ref st[kMaxLevels * kFanout + 8];
    int sp = 0;
    st[sp++] = root;
    std::size_t cnt = 0;
    while (sp) {
      const Ref n = st[--sp];
      for (int q = 0; q < kFanout; ++q) {
        const Ref c = mem_.child(n, q);
        const Ref bit = c >> 31;
        cnt += live_leaf(c);
        st[sp] = c;
        sp += static_cast<int>(bit ^ 1u);
      }
    }
    count += cnt;
  }
  // Counting needs no read of a leaf: its tag is enough. Listing the points reads them.
  // report_all walks one subtree of one level. Whether a child is empty, a leaf or a node is random from one child to
  // the next, so a branch on it is mispredicted about once per result, and that was about half the time of a large
  // range query. Instead the four children are classified with arithmetic: a leaf reference or kNil has the top bit
  // set, and a node reference does not. The walk is iterative; the next node goes on a stack and a leaf into a
  // buffer, each written unconditionally and counted only if it is real.
  void report_all(Ref root, std::size_t& count, std::vector<Point<D>>* out) const {
    if constexpr (kScan) {
      // Two binary searches cost more than walking a small subtree, so only a cell that would hold at least
      // kScanMin points on average, counting only the cells of its level that hold any point (scan_occ_), is answered
      // from the arrays. Counting the whole domain instead (an even spread) gave the same rule for uniform points,
      // but a set in a small corner of the domain, or a clustered one, never qualified: docs/findings.md, "NYC taxi".
      const auto h = mem_.known(root);
      if (!scan_keys_.empty() &&
          size_ >= kScanMin * scan_occ_[static_cast<std::size_t>(std::min<int>(h.k, kCoordBits))]) {
        // The points under a cell are one run of the Morton order: the cell is [corner, corner + 2^k) on each axis.
        const std::uint64_t lo_key = morton(h.corner);
        const std::uint64_t hi_key = h.k >= 32 ? ~std::uint64_t{0} : lo_key + ((std::uint64_t{1} << (2 * h.k)) - 1);
        const auto lo = std::lower_bound(scan_keys_.begin(), scan_keys_.end(), lo_key) - scan_keys_.begin();
        const auto hi = std::upper_bound(scan_keys_.begin() + lo, scan_keys_.end(), hi_key) - scan_keys_.begin();
        count += static_cast<std::size_t>(hi - lo);
        auto d0 = dead_.begin(), d1 = dead_.begin();
        if (!dead_.empty()) {
          d0 = std::lower_bound(dead_.begin(), dead_.end(), static_cast<std::uint32_t>(lo));
          d1 = std::lower_bound(d0, dead_.end(), static_cast<std::uint32_t>(hi));
          count -= static_cast<std::size_t>(d1 - d0);
        }
        std::ptrdiff_t a0 = 0, a1 = 0;
        if (!add_keys_.empty()) {
          a0 = std::lower_bound(add_keys_.begin(), add_keys_.end(), lo_key) - add_keys_.begin();
          a1 = std::upper_bound(add_keys_.begin() + a0, add_keys_.end(), hi_key) - add_keys_.begin();
          count += static_cast<std::size_t>(a1 - a0);
        }
        if (out) {
          auto from = lo;
          for (auto t = d0; t != d1; ++t) {
            out->insert(out->end(), scan_pts_.begin() + from, scan_pts_.begin() + *t);
            from = *t + 1;
          }
          out->insert(out->end(), scan_pts_.begin() + from, scan_pts_.begin() + hi);
          out->insert(out->end(), add_pts_.begin() + a0, add_pts_.begin() + a1);
        }
        return;
      }
    }
    if (!out) {
      count_all(root, count);
      return;
    }
    constexpr int kBuf = 256;
    Ref st[kMaxLevels * kFanout + 8];
    Ref lv[kBuf + kFanout];
    int sp = 0, nl = 0;
    st[sp++] = root;
    auto flush = [&] {
      for (int i = 0; i < nl; ++i) out->push_back(mem_.corner(lv[i]));
      count += static_cast<std::size_t>(nl);
      nl = 0;
    };
    while (sp) {
      const Ref n = st[--sp];
      for (int q = 0; q < kFanout; ++q) {
        const Ref c = mem_.child(n, q);
        const Ref bit = c >> 31;
        lv[nl] = c;
        nl += static_cast<int>(live_leaf(c));
        st[sp] = c;
        sp += static_cast<int>(bit ^ 1u);
      }
      if (nl >= kBuf) flush();
    }
    flush();
  }
  void range_visit(Ref n, const Box<D>& r, const Box<D>& outer, std::size_t& count, std::vector<Point<D>>* out) const {
    const auto hn = mem_.known(n);
    const std::int64_t half = std::int64_t{1} << (hn.k - 1);
    for (int q = 0; q < kFanout; ++q) {
      Box<D> qb;
      for (int d = 0; d < D; ++d) {
        qb.lo[d] = static_cast<std::int64_t>(hn.corner[d]) + ((q >> d) & 1) * half;
        qb.hi[d] = qb.lo[d] + half - 1;
      }
      if (box_disjoint(qb, r)) continue;
      Ref c = mem_.child(n, q);
      if (c == kNil) continue;
      if (is_leaf(c)) {
        if (is_dead(c)) continue;
        const Point<D> pt = mem_.corner(c);
        if (box_contains(r, pt)) report(pt, count, out);
        continue;
      }
      const auto h = mem_.head(c);
      Box<D> cb = cell_box(h.corner, h.k);
      if (box_disjoint(cb, r)) continue;
      if (box_inside(outer, cb))
        report_all(c, count, out);
      else
        range_visit(c, r, outer, count, out);
    }
  }

  using Ball = sqt::Ball<D>;

  void ball_visit(Ref n, const Ball& b, std::size_t& count, std::vector<Point<D>>* out) const {
    const auto hn = mem_.known(n);
    const std::int64_t half = std::int64_t{1} << (hn.k - 1);
    for (int q = 0; q < kFanout; ++q) {
      Box<D> qb;
      for (int d = 0; d < D; ++d) {
        qb.lo[d] = static_cast<std::int64_t>(hn.corner[d]) + ((q >> d) & 1) * half;
        qb.hi[d] = qb.lo[d] + half - 1;
      }
      if (dist2(b.c, qb) > b.r2) continue;
      Ref ch = mem_.child(n, q);
      if (ch == kNil) continue;
      if (is_leaf(ch)) {
        if (is_dead(ch)) continue;
        const Point<D> pt = mem_.corner(ch);
        if (dist2(b.c, pt) <= b.r2) report(pt, count, out);
        continue;
      }
      const auto h = mem_.head(ch);
      const Box<D> cb = cell_box(h.corner, h.k);
      if (dist2(b.c, cb) > b.r2) continue;
      if (far_dist2(b.c, cb) <= b.outer2)
        report_all(ch, count, out);
      else
        ball_visit(ch, b, count, out);
    }
  }

  // As SkipQuadtree::find_critical. `lvl` is the skip level of p; a leaf's point is read only on level 0, under a
  // critical square, because a leaf's tag is enough to know what it is.
  void find_critical(Ref p, int lvl, const Ball& b, const std::unordered_set<Ref>& init_red,
                     std::unordered_set<Ref>& seen, std::vector<Ref>& green, std::vector<Ref>& red, std::size_t& count,
                     std::vector<Point<D>>* out, std::vector<std::pair<Point<D>, int>>* critical) const {
    if (!seen.insert(p).second) return;
    const auto hp = mem_.known(p);
    const Box<D> pb = cell_box(hp.corner, hp.k);
    struct Kid {
      Ref n;
      Box<D> box;
      int kind;  // 0 leaf, 2 in (inside the grown ball), 3 stabbing; cells that miss the ball are not kept
    };
    std::array<Kid, kFanout> kids;
    int nk = 0;
    const std::int64_t half = std::int64_t{1} << (hp.k - 1);
    for (int q = 0; q < kFanout; ++q) {
      Box<D> qb;  // a quadrant that misses the ball holds only out-cells; they need no read
      for (int d = 0; d < D; ++d) {
        qb.lo[d] = static_cast<std::int64_t>(hp.corner[d]) + ((q >> d) & 1) * half;
        qb.hi[d] = qb.lo[d] + half - 1;
      }
      if (dist2(b.c, qb) > b.r2) continue;
      const Ref ch = mem_.child(p, q);
      if (ch == kNil || is_dead(ch)) continue;
      Kid& k = kids[static_cast<std::size_t>(nk)];
      k.n = ch;
      if (is_leaf(ch)) {
        k.kind = 0;
      } else {
        const auto h = mem_.head(ch);
        k.box = cell_box(h.corner, h.k);
        if (dist2(b.c, k.box) > b.r2) continue;
        k.kind = far_dist2(b.c, k.box) <= b.outer2 ? 2 : 3;
      }
      ++nk;
    }
    for (int i = 0; i < nk; ++i) {
      const Kid& k = kids[static_cast<std::size_t>(i)];
      if (k.kind == 3 && covers_same_part(pb, k.box, b)) {  // p is not critical: the run goes on
        if (!init_red.count(k.n)) find_critical(k.n, lvl, b, init_red, seen, green, red, count, out, critical);
        return;
      }
    }
    green.push_back(p);
    if (lvl == 0) {
      if (critical) critical->push_back({hp.corner, hp.k});
      for (int i = 0; i < nk; ++i) {
        const Kid& k = kids[static_cast<std::size_t>(i)];
        if (k.kind == 0) {
          const Point<D> pt = mem_.corner(k.n);
          if (dist2(b.c, pt) <= b.r2) report(pt, count, out);
        } else if (k.kind == 2) {
          report_all(k.n, count, out);
        }
      }
    }
    for (int i = 0; i < nk; ++i) {
      const Kid& k = kids[static_cast<std::size_t>(i)];
      if (k.kind != 3) continue;
      red.push_back(k.n);
      if (!init_red.count(k.n)) find_critical(k.n, lvl, b, init_red, seen, green, red, count, out, critical);
    }
  }

  // Tombstone trees: rebuilds from the live points once dead leaves exceed the configured fraction (see
  // set_rebuild_threshold). Called after the erase's trace has ended, because the rebuild is untraced.
  void maybe_rebuild() {
    if (rebuild_dead_ >= 0 && ndead_ >= min_dead_ &&
        static_cast<double>(ndead_) > rebuild_dead_ * static_cast<double>(ndead_ + size_)) {
      ++auto_rebuilds_;
      rebuild();
    }
  }

  Mem mem_;
  Tracer* tr_;
  std::mt19937_64 rng_;
  std::vector<Ref> roots_;  // roots_[i] is the root of level i
  std::size_t size_ = 0;
  std::size_t ndead_ = 0;  // dead level-0 leaves still stored (tombstone trees)
  double rebuild_dead_ = 0.5;
  std::size_t min_dead_ = 16, auto_rebuilds_ = 0;
  // The level-0 points in Morton order with their keys, made by bulk_build. They let report_all answer for a whole
  // cell by two binary searches and a copy (D = 2, untraced trees only). Updates since the build are kept beside them
  // (see note_insert) until there are too many, when the arrays are dropped.
  bool overlay_ = true;
  std::array<std::size_t, kCoordBits + 1>
      scan_occ_{};  // per level, the cells holding a point of scan_pts_ at the build
  std::vector<std::uint64_t> scan_keys_;
  std::vector<Point<D>> scan_pts_;
  std::vector<std::uint32_t> dead_;      // indices into scan_keys_ of erased points, sorted
  std::vector<std::uint64_t> add_keys_;  // inserted points, sorted by key
  std::vector<Point<D>> add_pts_;
};

template <int D, class Tracer = NullTracer>
using Compact32SkipQuadtree = Compact32Impl<D, Tracer, false>;
template <int D, class Tracer = NullTracer>
using Tower32SkipQuadtree = Compact32Impl<D, Tracer, true>;  // compact32, relaid out in tower order after the build
// tower32 whose erase marks the leaf dead instead of unlinking it; see the comment at the top of the file.
template <int D, class Tracer = NullTracer>
using Tombstone32SkipQuadtree = Compact32Impl<D, Tracer, true, true>;

}  // namespace sqt
