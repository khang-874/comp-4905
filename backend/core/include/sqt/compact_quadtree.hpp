#pragma once
// Skip quadtree with compact nodes. Same algorithm, invariants and public operations as SkipQuadtree (see
// skip_quadtree.hpp and docs/paper-notes.md); what differs is how a node is stored.
//
//  * Nodes are named by a 32-bit Ref, not a pointer. Bit 31 says "leaf", so the search knows a child is a leaf
//    without loading it. In SkipQuadtree it has to read the child's head to find out.
//  * Leaves are their own type: a point and two links (16 bytes for D == 2, a quarter of a cache line). Internal
//    nodes have no payload a leaf needs and keep one cache line (64 bytes).
//  * Nodes live in two pools of fixed-size slots, one per type, handed out in address order and reused last in,
//    first out (like ArenaAllocator). The NodeAllocator argument of the constructor is accepted for the common
//    interface and ignored, so --alloc has no effect on this tree.
//
// The node id used in traces is the Ref itself. A leaf's skip level is not stored in the leaf: it is kept in a side
// table that only the tracer and the invariant check read, never an operation.

#include <algorithm>
#include <bit>
#include <cassert>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <new>
#include <optional>
#include <queue>
#include <random>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

#ifdef __linux__
#include <sys/mman.h>
#endif

#include "sqt/allocator.hpp"
#include "sqt/point.hpp"
#include "sqt/tracer.hpp"

namespace sqt {

namespace compact_detail {

// Fixed-size slots in 4096-slot chunks. Addresses never change. A slot's index is stable until it is freed.
// Chunks are page aligned and the free list is a stack filled in reverse, so slots are handed out in address order.
// Indices stay below 2^31 so that bit 31 of a Ref is free for the leaf tag.
template <class T>
class Pool {
 public:
  static constexpr std::size_t kChunk = 4096;
  Pool() = default;
  Pool(const Pool&) = delete;
  Pool& operator=(const Pool&) = delete;
  ~Pool() {
    for (char* c : chunks_) std::free(c);
  }
  std::uint32_t alloc() {
    if (free_.empty()) grow();
    std::uint32_t i = free_.back();
    free_.pop_back();
    return i;
  }
  void free(std::uint32_t i) { free_.push_back(i); }
  T* at(std::uint32_t i) const { return reinterpret_cast<T*>(chunks_[i / kChunk] + (i % kChunk) * sizeof(T)); }
  void swap(Pool& o) {
    chunks_.swap(o.chunks_);
    free_.swap(o.free_);
  }

 private:
  void grow() {
    std::size_t bytes = (sizeof(T) * kChunk + 4095) / 4096 * 4096;
    char* c = static_cast<char*>(std::aligned_alloc(4096, bytes));
    if (!c) throw std::bad_alloc();
#ifdef __linux__
    madvise(c, bytes, MADV_NOHUGEPAGE);  // as in ArenaAllocator: keeps sizes comparable
#endif
    std::size_t base = chunks_.size() * kChunk;
    if (base + kChunk >= (std::size_t{1} << 31)) throw std::bad_alloc();
    chunks_.push_back(c);
    for (std::size_t i = kChunk; i-- > 0;) free_.push_back(static_cast<std::uint32_t>(base + i));
  }
  std::vector<char*> chunks_;
  std::vector<std::uint32_t> free_;
};

}  // namespace compact_detail

template <int D, class Tracer = NullTracer>
class CompactSkipQuadtree {
 public:
  static constexpr int kFanout = 1 << D;
  static constexpr int kMaxLevels = 32;

  // A Ref names a node: bit 31 set means leaf, the low 31 bits are the slot index in that type's pool, and
  // kNil (all ones, which also has bit 31 set) means no node, so is_leaf tests for it first.
  using Ref = std::uint32_t;
  static constexpr Ref kNil = 0xffffffffu;
  static constexpr Ref kLeafBit = 0x80000000u;
  static bool is_leaf(Ref r) { return r != kNil && (r & kLeafBit) != 0; }

  // Internal node: one cache line.
  struct alignas(64) Node {
    Point<D> corner;
    std::uint8_t k;        // log2 of the cell side, at least 1
    std::uint8_t level;    // skip level
    std::uint16_t nchild;  // non-null children
    Ref parent;
    Ref down;
    std::array<Ref, kFanout> child;
  };
  // Leaf: a point and two links. Its k is 0 and its level is in the side table.
  struct Leaf {
    Point<D> corner;
    Ref parent;
    Ref down;
  };
  static constexpr std::size_t kLeafBytes = sizeof(Leaf);

  // What for_each_node hands out: untraced, for dumps and tests.
  struct NodeView {
    Ref id;
    Point<D> corner;
    int k, level, nchild;
    bool leaf;
    std::uint64_t addr;  // where the node is, for layout experiments
    Ref parent, down;
    std::array<Ref, kFanout> child;
    Point<D> raw_corner() const { return corner; }
    std::uint8_t raw_k() const { return static_cast<std::uint8_t>(k); }
    std::uint8_t raw_level() const { return static_cast<std::uint8_t>(level); }
    std::uint16_t raw_nchild() const { return static_cast<std::uint16_t>(nchild); }
    std::uint32_t raw_id() const { return id; }
    bool raw_leaf() const { return leaf; }
  };

  // The allocator argument exists only so every variant has the same constructor; nodes come from the pools.
  CompactSkipQuadtree(NodeAllocator&, Tracer& tracer, std::uint64_t seed = 1) : mem_(tracer), tr_(&tracer), rng_(seed) {
    roots_.push_back(mem_.new_node(Point<D>{}, kCoordBits, 0));
  }

  std::size_t size() const { return size_; }
  int levels() const { return static_cast<int>(roots_.size()); }
  std::size_t node_count() const { return mem_.nodes(); }
  const std::vector<Ref>& roots() const { return roots_; }

  bool contains(const Point<D>& p) {
    tr_->begin(Op::Locate);
    Ref path[kMaxLevels];
    locate_all(p, p, path);
    bool found = leaf_of(path[0], p) != kNil;
    tr_->end();
    return found;
  }

  bool insert(const Point<D>& p) {
    tr_->begin(Op::Insert);
    Ref path[kMaxLevels];
    locate_all(p, p, path);
    if (leaf_of(path[0], p) != kNil) {
      tr_->end();
      return false;
    }
    int h = random_height();
    while (levels() <= h) {
      Ref r = mem_.new_node(Point<D>{}, kCoordBits, levels());
      mem_.init_down(r, roots_.back());
      path[levels()] = r;
      roots_.push_back(r);
    }
    Ref below = kNil;
    for (int lvl = 0; lvl <= h; ++lvl) below = insert_at(path[lvl], p, lvl, below);
    ++size_;
    tr_->end();
    return true;
  }

  bool erase(const Point<D>& p) {
    tr_->begin(Op::Erase);
    Ref path[kMaxLevels];
    locate_all(p, p, path);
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
      if (mem_.known(n).nchild == 1 && mem_.parent(n) != kNil) splice(n);
    }
    while (levels() > 1 && mem_.head(roots_.back()).nchild == 0) {
      mem_.free_node(roots_.back());
      roots_.pop_back();
    }
    --size_;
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
      locate_all(a, b, path);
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
      locate_all(a, b, path);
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
    locate_all(q, q, path);
    Ref s = path[0];
    Point<D> best;
    for (;;) {
      Ref next = kNil;
      for (int i = 0; i < kFanout && next == kNil; ++i) next = mem_.child(s, i);
      if (is_leaf(next)) {
        best = mem_.corner(next);
        break;
      }
      mem_.head(next);
      s = next;
    }
    double best2 = dist2(q, best);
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

  // Untraced structural check, as SkipQuadtree::check_invariants.
  bool check_invariants(std::string* err = nullptr) const {
    auto fail = [&](const char* msg) {
      if (err) *err = msg;
      return false;
    };
    std::size_t leaves0 = 0, total = 0;
    for (int lvl = 0; lvl < levels(); ++lvl) {
      const Ref r = roots_[static_cast<std::size_t>(lvl)];
      const Node& rn = mem_.node(r);
      if (rn.k != kCoordBits || rn.parent != kNil) return fail("root is not the whole domain");
      if (lvl > 0 && rn.down != roots_[static_cast<std::size_t>(lvl - 1)]) return fail("root down link");
      std::vector<Ref> stack{r};
      while (!stack.empty()) {
        const Ref n = stack.back();
        stack.pop_back();
        ++total;
        const NodeView v = view(n);
        if (v.level != lvl) return fail("level field");
        const Ref dn = is_leaf(n) ? mem_.leaf(n).down : mem_.node(n).down;
        if (lvl == 0 ? dn != kNil : dn == kNil) return fail("down link presence");
        if (dn != kNil) {
          const NodeView d = view(dn);
          if (d.leaf != v.leaf || d.corner != v.corner || d.k != v.k || d.level != lvl - 1)
            return fail("down link target");
        }
        if (v.leaf) {
          if (lvl == 0) ++leaves0;
          continue;
        }
        const Node& nn = mem_.node(n);
        int cnt = 0;
        for (int q = 0; q < kFanout; ++q) {
          const Ref c = nn.child[static_cast<std::size_t>(q)];
          if (c == kNil) continue;
          ++cnt;
          const NodeView cv = view(c);
          if ((is_leaf(c) ? mem_.leaf(c).parent : mem_.node(c).parent) != n) return fail("parent pointer");
          if (cv.k >= nn.k) return fail("child not smaller than parent");
          if (!cell_contains(nn.corner, nn.k, cv.corner) || quadrant(cv.corner, nn.k) != q)
            return fail("child in wrong quadrant");
          stack.push_back(c);
        }
        if (cnt != nn.nchild) return fail("nchild count");
        if (nn.parent != kNil && cnt < 2) return fail("uncompressed node");
      }
    }
    if (leaves0 != size_) return fail("size mismatch");
    if (total != mem_.nodes()) return fail("node count mismatch");
    return true;
  }

 private:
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
    Leaf& leaf(Ref r) const { return *leaves_.at(r & ~kLeafBit); }
    // A leaf's level lives in a side table, an internal node's in the node. Never used to decide anything in an
    // operation, only to label trace events.
    int level(Ref r) const { return is_leaf(r) ? leaf_level_[r & ~kLeafBit] : node(r).level; }
    void set_leaf_level(Ref r, int level) {
      std::size_t i = r & ~kLeafBit;
      if (leaf_level_.size() <= i) leaf_level_.resize(i + 1);
      leaf_level_[i] = static_cast<std::uint8_t>(level);
    }

    // A node's cell: everything before `parent` for an internal node, the point for a leaf.
    View head(Ref r) const {
      if (is_leaf(r)) {
        rd(r, leaf(r), 0, sizeof(Point<D>));
        return {leaf(r).corner, 0, 0};
      }
      const Node& n = node(r);
      rd(r, n, 0, offsetof(Node, parent));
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
    Ref parent(Ref r) const {
      if (is_leaf(r)) {
        rd(r, leaf(r), offsetof(Leaf, parent), sizeof(Ref));
        return leaf(r).parent;
      }
      rd(r, node(r), offsetof(Node, parent), sizeof(Ref));
      return node(r).parent;
    }
    void set_parent(Ref r, Ref p) {
      if (is_leaf(r)) {
        wr(r, leaf(r), offsetof(Leaf, parent), sizeof(Ref));
        leaf(r).parent = p;
      } else {
        wr(r, node(r), offsetof(Node, parent), sizeof(Ref));
        node(r).parent = p;
      }
    }
    Ref down(Ref r) const {
      if (is_leaf(r)) {
        rd(r, leaf(r), offsetof(Leaf, down), sizeof(Ref));
        return leaf(r).down;
      }
      rd(r, node(r), offsetof(Node, down), sizeof(Ref));
      return node(r).down;
    }
    // One 4-byte write at the word holding k, level and nchild.
    void add_nchild(Ref n, int delta) {
      Node& x = node(n);
      wr(n, x, offsetof(Node, k), 4);
      x.nchild = static_cast<std::uint16_t>(x.nchild + delta);
    }

    // A new node is reported by its Alloc event, which covers all its bytes, so setting up a node that was just
    // created is not traced.
    void init_parent(Ref fresh, Ref p) {
      if (is_leaf(fresh))
        leaf(fresh).parent = p;
      else
        node(fresh).parent = p;
    }
    void init_down(Ref fresh, Ref d) {
      if (is_leaf(fresh))
        leaf(fresh).down = d;
      else
        node(fresh).down = d;
    }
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
      n->level = static_cast<std::uint8_t>(level);
      n->parent = kNil;
      n->down = kNil;
      n->child.fill(kNil);
      ++count_;
      tr_->touch(n, sizeof(Node), r, n->level, Access::Alloc);
      return r;
    }
    Ref new_leaf(const Point<D>& corner, int level) {
      Ref r = leaves_.alloc() | kLeafBit;
      Leaf* l = new (leaves_.at(r & ~kLeafBit)) Leaf{};
      l->corner = corner;
      l->parent = kNil;
      l->down = kNil;
      set_leaf_level(r, level);
      ++count_;
      tr_->touch(l, sizeof(Leaf), r, static_cast<std::uint8_t>(level), Access::Alloc);
      return r;
    }
    void free_node(Ref r) {
      if (is_leaf(r)) {
        tr_->touch(&leaf(r), sizeof(Leaf), r, static_cast<std::uint8_t>(level(r)), Access::Free);
        leaves_.free(r & ~kLeafBit);
      } else {
        tr_->touch(&node(r), sizeof(Node), r, node(r).level, Access::Free);
        nodes_.free(r);
      }
      --count_;
    }

    std::size_t nodes() const { return count_; }

   private:
    template <class T>
    void rd(Ref r, const T& obj, std::size_t off, std::size_t bytes) const {
      tr_->touch(reinterpret_cast<const char*>(&obj) + off, static_cast<std::uint32_t>(bytes), r,
                 static_cast<std::uint8_t>(level(r)), Access::Read);
    }
    template <class T>
    void wr(Ref r, const T& obj, std::size_t off, std::size_t bytes) const {
      tr_->touch(reinterpret_cast<const char*>(&obj) + off, static_cast<std::uint32_t>(bytes), r,
                 static_cast<std::uint8_t>(level(r)), Access::Write);
    }

    Tracer* tr_;
    compact_detail::Pool<Node> nodes_;
    compact_detail::Pool<Leaf> leaves_;
    std::vector<std::uint8_t> leaf_level_;  // tracing and checks only
    std::size_t count_ = 0;
  };

  // Untraced snapshot of a node, for for_each_node.
  NodeView view(Ref r) const {
    if (is_leaf(r)) {
      const Leaf& l = mem_.leaf(r);
      NodeView v{r, l.corner, 0, mem_.level(r), 0, true, reinterpret_cast<std::uint64_t>(&l), l.parent, l.down, {}};
      v.child.fill(kNil);
      return v;
    }
    const Node& n = mem_.node(r);
    return {r, n.corner, n.k, n.level, n.nchild, false, reinterpret_cast<std::uint64_t>(&n), n.parent, n.down, n.child};
  }

  // --- search ----------------------------------------------------------------
  // Deepest node reachable from n (within n's level) whose cell contains both a and b. n's head must already have
  // been read. A leaf child ends the walk without being loaded: its tag says it has no cell to enter.
  Ref descend(Ref n, const Point<D>& a, const Point<D>& b) const {
    for (;;) {
      const int k = mem_.known(n).k;
      int q = quadrant(a, k);
      if (q != quadrant(b, k)) return n;
      Ref c = mem_.child(n, q);
      if (c == kNil || is_leaf(c)) return n;
      const auto h = mem_.head(c);
      if (!cell_contains(h.corner, h.k, a) || !cell_contains(h.corner, h.k, b)) return n;
      n = c;
    }
  }

  // path[i] = smallest interesting cell of level i containing both a and b.
  void locate_all(const Point<D>& a, const Point<D>& b, Ref* path) const {
    Ref n = roots_.back();
    mem_.head(n);
    for (int lvl = levels() - 1;; --lvl) {
      n = descend(n, a, b);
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
  // Same height distribution as SkipQuadtree: heads before the first tails, capped at the top level.
  int random_height() {
    int h = std::countr_one(rng_());
    return h < kMaxLevels - 1 ? h : kMaxLevels - 1;
  }

  // As SkipQuadtree::insert_at: n is the deepest stored cell of level lvl containing p, leaf_below is p's leaf one
  // level down (kNil at level 0). Returns p's new leaf.
  Ref insert_at(Ref n, const Point<D>& p, int lvl, Ref leaf_below) {
    int q = quadrant(p, mem_.known(n).k);
    Ref c = mem_.child(n, q);
    Ref leaf = mem_.new_leaf(p, lvl);
    mem_.init_down(leaf, leaf_below);
    if (c == kNil) {
      mem_.init_parent(leaf, n);
      mem_.set_child(n, q, leaf);
      mem_.add_nchild(n, 1);
      return leaf;
    }
    // The occupant c does not contain p (else descend would have entered it); m is the smallest cell holding both.
    const Point<D> c_corner = mem_.head(c).corner;
    int k = enclosing_k(c_corner, p);
    Ref m = mem_.new_node(align(p, k), k, lvl);
    mem_.init_parent(m, n);
    mem_.init_child(m, quadrant(c_corner, k), c);
    mem_.init_child(m, quadrant(p, k), leaf);
    mem_.init_parent(leaf, m);
    mem_.set_parent(c, m);
    mem_.set_child(n, q, m);  // replaces c, so n's child count is unchanged
    if (lvl > 0) {
      // The same cell one level down is an ancestor of p's leaf there; climb until the side is k.
      Ref d = mem_.parent(leaf_below);
      while (mem_.head(d).k < k) d = mem_.parent(d);
      assert(mem_.known(d).k == k);
      mem_.init_down(m, d);
    }
    return leaf;
  }

  // Removes a non-root node left with a single child: the child takes its place under the parent.
  void splice(Ref n) {
    Ref only = kNil;
    for (int i = 0; i < kFanout && only == kNil; ++i) only = mem_.child(n, i);
    Ref par = mem_.parent(n);
    const auto hp = mem_.head(par);
    mem_.set_child(par, quadrant(mem_.known(n).corner, hp.k), only);
    mem_.set_parent(only, par);
    mem_.free_node(n);
  }

  // --- range -------------------------------------------------------------------
  void report(const Point<D>& pt, std::size_t& count, std::vector<Point<D>>* out) const {
    ++count;
    if (out) out->push_back(pt);
  }
  // Counting needs no read of a leaf: its tag is enough. Listing the points reads them.
  void report_all(Ref n, std::size_t& count, std::vector<Point<D>>* out) const {
    for (int q = 0; q < kFanout; ++q) {
      Ref c = mem_.child(n, q);
      if (c == kNil) continue;
      if (is_leaf(c)) {
        ++count;
        if (out) out->push_back(mem_.corner(c));
      } else {
        report_all(c, count, out);
      }
    }
  }
  // Box-query walk over level 0 below n, as SkipQuadtree::range_visit. n's head must be read.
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

  // Ball-query walk over level 0 below n, as SkipQuadtree::ball_visit.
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
      if (ch == kNil) continue;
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

  Mem mem_;
  Tracer* tr_;
  std::mt19937_64 rng_;
  std::vector<Ref> roots_;  // roots_[i] is the root of level i
  std::size_t size_ = 0;
};

}  // namespace sqt
