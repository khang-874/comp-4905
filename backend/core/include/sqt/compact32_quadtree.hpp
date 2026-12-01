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
#include "sqt/skip_algorithms.hpp"
#include "sqt/tombstone32_quadtree.hpp"
#include "sqt/tower32_quadtree.hpp"
#include "sqt/tracer.hpp"

namespace sqt {

// Stands in for a component the variant does not have (held with [[no_unique_address]], so it takes no space).
struct NoComponent {};

// Nodes are placed in the order they are created, so the copies of a cell made by different inserts end up far apart.
// relayout() re-places every node so that the copies of a cell follow each other ("tower" order); with
// RelayoutAfterBuild set, the benchmark calls it once after building the tree.
template <int D, class Tracer = NullTracer, bool RelayoutAfterBuild = false, bool Tombstone = false>
class Compact32Impl {
 public:
  static constexpr int kFanout = 1 << D;
  static constexpr int kMaxLevels = 32;
  static constexpr int kDim = D;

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
  // The counting and the decision live in TombstoneState (tombstone32_quadtree.hpp); other trees have none of it.
  std::size_t dead_count() const {
    if constexpr (Tombstone) return dead_state_.dead();
    return 0;
  }
  std::size_t auto_rebuilds() const {
    if constexpr (Tombstone) return dead_state_.auto_rebuilds();
    return 0;
  }
  void set_rebuild_threshold(double frac, std::size_t min_dead = 16) {
    if constexpr (Tombstone) dead_state_.set_threshold(frac, min_dead);
  }
  double rebuild_threshold() const {
    if constexpr (Tombstone) return dead_state_.threshold();
    return TombstoneState{}.threshold();
  }
  int levels() const { return static_cast<int>(roots_.size()); }
  std::size_t node_count() const { return mem_.nodes(); }
  const std::vector<Ref>& roots() const { return roots_; }

  // Locates p on every level and checks the level-0 leaf; a dead leaf (tombstone trees) counts as absent.
  bool contains(const Point<D>& p) {
    tr_->begin(Op::Locate);
    Ref path[kMaxLevels];
    locate_all(p, p, path);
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
    locate_all(p, p, path, w);
    if (const Ref old = leaf_of(path[0], p); old != kNil) {
      if constexpr (Tombstone) {
        if (is_dead(old)) {  // the leaf is still there: clear the mark. The point keeps the height it had.
          mem_.set_child(path[0], quadrant(p, mem_.known(path[0]).k), old & ~kDead);
          dead_state_.revive();
          ++size_;
          note_insert(p);
          tr_->end();
          return true;
        }
      }
      tr_->end();
      return false;
    }
    int h = algo::random_height<kMaxLevels>(rng_);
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
    locate_all(p, p, path, w);
    if constexpr (Tombstone) {
      const Ref l = leaf_of(path[0], p);
      if (l == kNil || is_dead(l)) {
        tr_->end();
        return false;
      }
      mem_.set_child(path[0], quadrant(p, mem_.known(path[0]).k), l | kDead);
      dead_state_.mark_dead();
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
    // Top down, a cell left with one child is spliced out unless it is the root of its level. There is no parent
    // field, so the test is the roots, and the parent comes from the walk (parent_of).
    algo::unlink_leaf<D>(
        mem_, levels(), path, p, [this](Ref n, int lvl) { return n != roots_[static_cast<std::size_t>(lvl)]; },
        [this, &w](Ref n, int lvl) { return parent_of(n, lvl, w); });
    algo::drop_empty_levels(mem_, roots_);
    --size_;
    note_erase(p);
    tr_->end();
    return true;
  }

  // As SkipQuadtree::approx_range.
  std::size_t approx_range(const Box<D>& r, double eps, std::vector<Point<D>>* out = nullptr) {
    tr_->begin(Op::Range);
    const std::size_t count = algo::approx_range<D>(mem_, roots_.back(), levels(), r, eps, out, whole());
    tr_->end();
    return count;
  }

  // As SkipQuadtree::approx_range_ball.
  std::size_t approx_range_ball(const Point<D>& c, double r, double eps, std::vector<Point<D>>* out = nullptr) {
    tr_->begin(Op::Range);
    const std::size_t count = algo::approx_range_ball<D>(mem_, roots_.back(), levels(), c, r, eps, out, whole());
    tr_->end();
    return count;
  }

  // As SkipQuadtree::approx_range_ball_critical. A leaf is read only where it can be reported: on level 0, under a
  // critical square.
  std::size_t approx_range_ball_critical(const Point<D>& c, double r, double eps, std::vector<Point<D>>* out = nullptr,
                                         std::vector<std::pair<Point<D>, int>>* critical = nullptr) {
    tr_->begin(Op::Range);
    const std::size_t count = algo::approx_range_ball_critical<D>(mem_, roots_.back(), roots_[0], levels(), size_, c, r,
                                                                  eps, out, critical, whole());
    tr_->end();
    return count;
  }

  // As SkipQuadtree::approx_nn.
  std::optional<Point<D>> approx_nn(const Point<D>& q, double eps) {
    tr_->begin(Op::NN);
    auto best = algo::approx_nn<D>(mem_, roots_.back(), roots_[0], levels(), size_, q, eps);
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

  // Tower order (TowerOrder, tower32_quadtree.hpp): see there for what these do. Both are untraced.
  void relayout() { TowerOrder::relayout(*this); }
  void bulk_build(const std::vector<Point<D>>& pts) { TowerOrder::bulk_build(*this, pts); }

  // Turns the whole-cell shortcut (report_all answering a cell from the Morton-sorted arrays) on or off; on by default.
  // Off, bulk_build and rebuild() do not make the arrays, so report_all always walks the nodes, and the tree is the
  // same as without the shortcut ever having existed (no extra memory, no overlay upkeep). Turning it off drops the
  // arrays at once; turning it on takes effect at the next bulk_build or rebuild(). No effect for D != 2 or traced
  // trees, which never have the shortcut.
  // This is the same switch as set_overlay(): the whole-cell shortcut and the update overlay both live on the arrays.
  void set_shortcut(bool on) {
    overlay_ = on;
    if (!on) drop_shortcut();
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
    if constexpr (Tombstone) dead_state_.clear();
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
    if (dead0 != dead_count()) return fail("dead count mismatch");
    if (leaves0 != size_ + dead_count()) return fail("size mismatch");
    if (total != mem_.nodes()) return fail("node count mismatch");
    return true;
  }

 private:
  friend struct TowerOrder;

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
      bool leaf() const { return k == 0; }
    };

    // The layout's hooks for algo:: (skip_algorithms.hpp). A reference carries a leaf tag, so a leaf is known without
    // loading it.
    using Ref = Compact32Impl::Ref;
    static constexpr bool kLeafTag = true;
    static constexpr Ref nil() { return kNil; }
    static constexpr bool is_nil(Ref r) { return r == kNil; }
    static bool leaf_by_tag(Ref r) { return is_leaf(r); }
    // Dead marks exist only in a tombstone tree; nodes store no parent. A dead leaf is still a leaf by its tag.
    static constexpr bool kHasDead = Tombstone;
    static constexpr bool kParentLinks = false;
    static constexpr bool is_dead(Ref r) { return Compact32Impl::is_dead(r); }
    // As in CompactSkipQuadtree: a leaf's tag is read for free, its point only where needed.
    View peek(Ref c) const { return is_leaf(c) ? View{Point<D>{}, 0, 0} : head(c); }
    Point<D> point(Ref leaf) const { return corner(leaf); }
    static bool is_leaf_child(Ref c) { return is_leaf(c); }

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

  static_assert(algo::SkipLayout<Mem>);

  // --- search ----------------------------------------------------------------
  // The search is the paper's, shared by every variant (skip_algorithms.hpp); these forward to it with this layout.
  // path[i] = smallest interesting cell of level i containing both a and b.
  void locate_all(const Point<D>& a, const Point<D>& b, Ref* path) const {
    algo::locate_all<D>(mem_, roots_.back(), levels(), a, b, path);
  }
  // The same, and records every cell visited in w, which insert and erase use instead of parent links.
  void locate_all(const Point<D>& a, const Point<D>& b, Ref* path, Walk& w) const {
    algo::locate_all<D>(mem_, roots_.back(), levels(), a, b, path, [&w](int lvl, int depth, Ref cell) {
      w.cell[lvl][depth] = cell;
      w.len[lvl] = depth + 1;
    });
  }
  // The leaf holding p directly under n, or kNil.
  Ref leaf_of(Ref n, const Point<D>& p) const { return algo::leaf_of<D>(mem_, n, p); }

  // --- update ----------------------------------------------------------------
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

  // --- range -------------------------------------------------------------------
  // The queries (algo::approx_range and the others) are shared; what they ask of this layout is `whole`: report a cell
  // wholly inside the region. Here that is report_all below, with the whole-cell shortcut on top of the walk.
  auto whole() const {
    return
        [this](const Mem&, Ref cell, std::size_t& count, std::vector<Point<D>>* out) { report_all(cell, count, out); };
  }
  // The whole-cell shortcut (WholeCellShortcut in tower32_quadtree.hpp): a cell holding enough points is answered from
  // the Morton-sorted arrays. Only for D == 2 and untraced trees, because the arrays are not part of the traced model.
  static constexpr bool kScan = D == 2 && std::is_same_v<Tracer, NullTracer>;
  void drop_shortcut() {
    if constexpr (kScan) shortcut_.drop();
  }
  void note_insert(const Point<D>& p) {
    if constexpr (kScan) shortcut_.note_insert(p, size_);
  }
  void note_erase(const Point<D>& p) {
    if constexpr (kScan) shortcut_.note_erase(p, size_);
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
      const auto h = mem_.known(root);
      if (shortcut_.try_report(h.corner, h.k, size_, count, out)) return;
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
  // Tombstone trees: rebuilds from the live points once dead leaves exceed the configured fraction (see
  // set_rebuild_threshold). Called after the erase's trace has ended, because the rebuild is untraced.
  void maybe_rebuild() {
    if constexpr (Tombstone) {
      if (dead_state_.should_rebuild(size_)) {
        dead_state_.note_rebuild();
        rebuild();
      }
    }
  }

  Mem mem_;
  Tracer* tr_;
  std::mt19937_64 rng_;
  std::vector<Ref> roots_;  // roots_[i] is the root of level i
  std::size_t size_ = 0;
  // Dead-leaf count and rebuild policy (tombstone trees only).
  [[no_unique_address]] std::conditional_t<Tombstone, TombstoneState, NoComponent> dead_state_;
  // Whether the whole-cell shortcut is wanted (set_shortcut), and its arrays and update overlay (D = 2, untraced only).
  bool overlay_ = true;
  [[no_unique_address]] std::conditional_t<kScan, WholeCellShortcut<D>, NoComponent> shortcut_;
};

// compact32: everything in this file.
template <int D, class Tracer = NullTracer>
using Compact32SkipQuadtree = Compact32Impl<D, Tracer, false>;
// tower32: compact32, relaid out in tower order after the build; what it adds is in tower32_quadtree.hpp.
template <int D, class Tracer = NullTracer>
using Tower32SkipQuadtree = Compact32Impl<D, Tracer, true>;
// tombstone32: tower32 whose erase marks the leaf dead instead of unlinking it; what it adds is in
// tombstone32_quadtree.hpp (the mark itself is `kDead` above).
template <int D, class Tracer = NullTracer>
using Tombstone32SkipQuadtree = Compact32Impl<D, Tracer, true, true>;

}  // namespace sqt
