#pragma once
// What tower32 adds to compact32. Same nodes, same operations; two things on top.
//
//  * TowerOrder: where the nodes are. Nodes are placed in the order they are created, so the copies of a cell made by
//    different inserts end up far apart. TowerOrder re-places (relayout) or builds (bulk_build) the tree so that the
//    copies of a cell on the levels follow each other, with the level-0 nodes in depth-first order. Measured in
//    docs/findings.md, "Compact32 and tower32: 32-byte nodes, and a relayout in tower order".
//  * WholeCellShortcut<D>: the Morton-sorted arrays that bulk_build makes, and the update overlay kept beside them. A
//    query region that wholly contains a cell reports its points as one run of the Morton order instead of walking
//    the subtree. Untraced, so only for D == 2 and NullTracer trees. Measured in docs/findings.md, "Reporting a whole
//    cell as one run of the Morton order".
//
// Both are components of Compact32Impl (compact32_quadtree.hpp), which includes this file before the class.

#include <algorithm>
#include <array>
#include <bit>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <map>
#include <unordered_map>
#include <utility>
#include <vector>

#include "sqt/point.hpp"

namespace sqt {

// The level-0 points in Morton order with their keys, made by bulk_build. They let a tree report a whole cell by two
// binary searches and a copy (D = 2, untraced trees only). Updates since the build are kept beside them (see
// note_insert) until there are too many, when the arrays are dropped. The tree holds one only where it can be used and
// keeps the on/off switch itself.
template <int D>
class WholeCellShortcut {
  static_assert(D == 2, "the Morton key is for two dimensions");

 public:
  // A cell is answered from the arrays only if it would hold at least this many points on average.
  static constexpr std::size_t kScanMin = 8;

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

  // Forgets the sorted arrays and the update overlay; the tree then walks the nodes.
  void drop() {
    scan_keys_.clear();
    scan_pts_.clear();
    dead_.clear();
    add_keys_.clear();
    add_pts_.clear();
  }

  // Makes the arrays from the distinct points `P` in Morton order (replaces whatever was there).
  void build(const std::vector<Point<D>>& P) {
    drop();
    const std::size_t m = P.size();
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

  // Updates after a build are kept beside the sorted arrays instead of dropping them: an erased array point goes into
  // `dead_` (its index, sorted), an inserted point into `add_keys_`/`add_pts_` (sorted by key). A point erased from
  // the arrays and inserted again just leaves `dead_`; a point inserted and erased again just leaves the additions.
  // When they hold more than size/64 entries (at least 256) the arrays are dropped; rebuild() makes them again.
  // `size` is the number of live points after the update.
  void note_insert(const Point<D>& p, std::size_t size) {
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
    check_overlay(size);
  }
  void note_erase(const Point<D>& p, std::size_t size) {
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
    check_overlay(size);
  }

  // Answers "report everything under the cell with this corner and side 2^k" from the arrays, adding to `count` and,
  // if `out` is not null, appending the points. Returns false (and touches nothing) when the arrays are gone or the
  // cell is too small to be worth two binary searches: it must hold at least kScanMin points on average, counting
  // only the cells of its level that hold any point (scan_occ_). Counting the whole domain instead (an even spread)
  // gave the same rule for uniform points, but a set in a small corner of the domain, or a clustered one, never
  // qualified: docs/findings.md, "NYC taxi". `size` is the number of live points.
  bool try_report(const Point<D>& corner, int k, std::size_t size, std::size_t& count,
                  std::vector<Point<D>>* out) const {
    if (scan_keys_.empty() || size < kScanMin * scan_occ_[static_cast<std::size_t>(std::min<int>(k, kCoordBits))])
      return false;
    // The points under a cell are one run of the Morton order: the cell is [corner, corner + 2^k) on each axis.
    const std::uint64_t lo_key = morton(corner);
    const std::uint64_t hi_key = k >= 32 ? ~std::uint64_t{0} : lo_key + ((std::uint64_t{1} << (2 * k)) - 1);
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
    return true;
  }

 private:
  // Too many pending updates make the overlay slower than the walk it replaces, so the arrays are dropped.
  void check_overlay(std::size_t size) {
    if (dead_.size() + add_keys_.size() > std::max<std::size_t>(256, size / 64)) drop();
  }

  // per level, the cells holding a point of scan_pts_ at the build
  std::array<std::size_t, kCoordBits + 1> scan_occ_{};
  std::vector<std::uint64_t> scan_keys_;
  std::vector<Point<D>> scan_pts_;
  std::vector<std::uint32_t> dead_;      // indices into scan_keys_ of erased points, sorted
  std::vector<std::uint64_t> add_keys_;  // inserted points, sorted by key
  std::vector<Point<D>> add_pts_;
};

// Places the nodes of a Compact32Impl in tower order; a friend of the tree because it writes the pools and the roots.
struct TowerOrder {
  // Re-places every node in tower order: the level-0 nodes in depth-first order, each directly followed by its copies
  // on the higher levels (an internal node's copies are found by following `down`; a leaf's by its point). Untraced,
  // and it changes only where the nodes are, not the tree.
  template <class Tree>
  static void relayout(Tree& t) {
    using Ref = typename Tree::Ref;
    constexpr int D = Tree::kDim;
    std::vector<Ref> base;  // level-0 nodes, depth first, children in slot order
    std::vector<Ref> stack{t.roots_[0]};
    while (!stack.empty()) {
      Ref r = Tree::strip(stack.back());
      stack.pop_back();
      base.push_back(r);
      if (!Tree::is_leaf(r))
        for (int q = Tree::kFanout; q-- > 0;)
          if (Ref c = t.mem_.node(r).child[static_cast<std::size_t>(q)]; c != Tree::kNil) stack.push_back(c);
    }
    std::map<Point<D>, Ref> leaf0;
    for (Ref r : base)
      if (Tree::is_leaf(r)) leaf0[t.mem_.leaf(r).corner] = r;
    std::unordered_map<Ref, std::vector<Ref>> tower;  // level-0 node -> its copies, lowest level first
    for (std::size_t lvl = 1; lvl < t.roots_.size(); ++lvl) {
      std::vector<Ref> nodes{t.roots_[lvl]};
      for (std::size_t i = 0; i < nodes.size(); ++i) {
        Ref r = nodes[i];
        if (Tree::is_leaf(r)) {
          tower[leaf0.at(t.mem_.leaf(r).corner)].push_back(r);
          continue;
        }
        Ref b = r;
        while (t.mem_.node(b).down != Tree::kNil) b = t.mem_.node(b).down;
        tower[b].push_back(r);
        for (Ref c : t.mem_.node(r).child)
          if (c != Tree::kNil) nodes.push_back(c);
      }
    }
    std::vector<Ref> inodes, lnodes;
    auto emit = [&](Ref r) { (Tree::is_leaf(r) ? lnodes : inodes).push_back(r); };
    for (Ref b : base) {
      emit(b);
      if (auto it = tower.find(b); it != tower.end())
        for (Ref r : it->second) emit(r);
    }
    std::vector<Ref> imap, lmap;
    t.mem_.adopt(inodes, lnodes, imap, lmap);
    for (Ref& r : t.roots_) r = imap[r];
  }

  // Builds the whole tree from `pts` in one pass, already in tower order, instead of inserting the points one by one
  // and calling relayout(). The tree must be empty. Points get their heights from the same random sequence as
  // insert(), in input order, so for distinct points the result is the tree that inserting them in this order and
  // then calling relayout() gives, node for node (the tests check this); duplicates are dropped. Steps: sort the
  // points in Morton order; for each level build its compressed quadtree from the sorted points that reach it
  // (a node is the smallest cell containing a run of points; the run splits into quadrants by binary search); link
  // each node to its copy one level down by walking the two levels' preorders together; place the nodes in tower
  // order. Time O(n log n) for the sort, then O(n) expected. Untraced.
  template <class Tree>
  static void bulk_build(Tree& t, const std::vector<Point<Tree::kDim>>& pts) {
    constexpr int D = Tree::kDim;
    using Ref = typename Tree::Ref;
    using Node = typename Tree::Node;
    using Leaf = typename Tree::Leaf;
    assert(t.size_ == 0 && "bulk_build needs an empty tree");
    const std::size_t total_in = pts.size();
    if (total_in == 0) return;
    std::vector<std::uint32_t> order(total_in);
    for (std::size_t i = 0; i < total_in; ++i) order[i] = static_cast<std::uint32_t>(i);
    if constexpr (D == 2) {
      std::vector<std::pair<std::uint64_t, std::uint32_t>> keyed(total_in);
      for (std::size_t i = 0; i < total_in; ++i) keyed[i] = {WholeCellShortcut<2>::morton(pts[i]), order[i]};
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
      if (keep[i]) height[i] = algo::random_height<Tree::kMaxLevels>(t.rng_);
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
      std::array<Ref, Tree::kFanout> child;
    };
    std::vector<std::vector<TNode>> nodes(static_cast<std::size_t>(nlev));
    // The compressed quadtree of one level; a node's cell is the smallest one containing its run [lo, hi) of points.
    auto make = [&](auto&& self, std::vector<TNode>& out, const std::vector<std::uint32_t>& sl, std::size_t lo,
                    std::size_t hi) -> Ref {
      if (hi - lo == 1) return static_cast<Ref>(lo) | Tree::kLeafBit;
      const int k = enclosing_k(P[sl[lo]], P[sl[hi - 1]]);
      const std::size_t id = out.size();
      TNode fresh{align(P[sl[lo]], k), k, 0, Tree::kNil, {}};
      fresh.child.fill(Tree::kNil);
      out.push_back(fresh);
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
      TNode root{Point<D>{}, kCoordBits, 0, Tree::kNil, {}};  // the root is the whole domain, whatever it holds
      root.child.fill(Tree::kNil);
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
      up[static_cast<std::size_t>(L)].assign(nodes[static_cast<std::size_t>(L)].size(), Tree::kNil);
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
      final_i[static_cast<std::size_t>(L)].assign(nodes[static_cast<std::size_t>(L)].size(), Tree::kNil);
      final_l[static_cast<std::size_t>(L)].assign(sel[static_cast<std::size_t>(L)].size(), Tree::kNil);
    }
    std::vector<std::pair<int, std::uint32_t>> iorder, lorder;  // (level, index in that level)
    for (std::uint32_t b = 0; b < nodes[0].size(); ++b) {
      int L = 0;
      std::uint32_t idx = b;
      for (;;) {
        final_i[static_cast<std::size_t>(L)][idx] = static_cast<Ref>(iorder.size());
        iorder.push_back({L, idx});
        if (L + 1 >= nlev || up[static_cast<std::size_t>(L)][idx] == Tree::kNil) break;
        idx = up[static_cast<std::size_t>(L)][idx];
        ++L;
      }
    }
    std::vector<std::uint32_t> cursor(static_cast<std::size_t>(nlev), 0);
    for (std::uint32_t g = 0; g < m; ++g)
      for (int L = 0; L <= H[g]; ++L) {
        const std::uint32_t rank = L == 0 ? g : cursor[static_cast<std::size_t>(L)]++;
        final_l[static_cast<std::size_t>(L)][rank] = static_cast<Ref>(lorder.size()) | Tree::kLeafBit;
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
      x.down = L == 0 ? Tree::kNil : final_i[static_cast<std::size_t>(L - 1)][t.down];
      for (std::size_t q = 0; q < Tree::kFanout; ++q) {
        const Ref c = t.child[q];
        x.child[q] = c == Tree::kNil    ? Tree::kNil
                     : Tree::is_leaf(c) ? final_l[static_cast<std::size_t>(L)][c & ~Tree::kLeafBit]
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
    t.mem_.load(ni, nl, li, ll);
    t.roots_.assign(static_cast<std::size_t>(nlev), Tree::kNil);
    for (int L = 0; L < nlev; ++L) t.roots_[static_cast<std::size_t>(L)] = final_i[static_cast<std::size_t>(L)][0];
    t.size_ = m;
    if constexpr (Tree::kScan) {
      t.shortcut_.drop();
      if (t.overlay_) t.shortcut_.build(P);
    }
  }
};

}  // namespace sqt
