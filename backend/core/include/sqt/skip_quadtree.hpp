#pragma once
// Baseline pointer-based skip quadtree after Eppstein, Goodrich and Sun,
// "The Skip Quadtree: A Simple Dynamic Data Structure for Multidimensional
// Data" (IJCGA 2008).
//
// Level 0 is a compressed quadtree over all points. Level i is a compressed
// quadtree over the points of level i-1 that survived a fair coin flip. Every
// node of level i keeps a `down` pointer to the node with the same cell in
// level i-1 (that cell is always present below, because level i-1 holds a
// superset of the points).
//
// A node is either a leaf (k == 0, its cell is the point itself) or an
// interesting cell: one with points in at least two quadrants. The root of
// each level is the whole domain and is exempt from that rule.
//
// Every node field read or written is reported to the Tracer; see tracer.hpp.

#include <array>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <queue>
#include <random>
#include <string>
#include <utility>
#include <vector>

#include "sqt/allocator.hpp"
#include "sqt/point.hpp"
#include "sqt/tracer.hpp"

namespace sqt {

template <int D, class Tracer = NullTracer>
class SkipQuadtree {
 public:
  static constexpr int kFanout = 1 << D;
  static constexpr int kMaxLevels = 32;

  // 64 bytes for D == 2: one cache line when the allocator aligns it.
  struct Node {
    Point<D> corner;
    std::uint8_t k;        // log2 of the cell side; 0 for a leaf
    std::uint8_t level;    // skip level
    std::uint16_t nchild;  // non-null children
    std::uint32_t id;      // stable id for tracing and drawing
    Node* parent;
    Node* down;
    std::array<Node*, kFanout> child;

    bool leaf() const { return k == 0; }
  };

  SkipQuadtree(NodeAllocator& alloc, Tracer& tracer, std::uint64_t seed = 1)
      : alloc_(&alloc), tr_(&tracer), rng_(seed) {
    roots_.push_back(new_node(Point<D>{}, kCoordBits, 0));
  }
  SkipQuadtree(const SkipQuadtree&) = delete;
  SkipQuadtree& operator=(const SkipQuadtree&) = delete;
  ~SkipQuadtree() {
    for (Node* r : roots_) destroy(r);
  }

  std::size_t size() const { return size_; }
  int levels() const { return static_cast<int>(roots_.size()); }
  std::size_t node_count() const { return nodes_; }
  const Node* root(int level) const { return roots_[static_cast<std::size_t>(level)]; }

  bool contains(const Point<D>& p) {
    tr_->begin(Op::Locate);
    Node* path[kMaxLevels];
    locate_all(p, p, path);
    bool found = leaf_of(path[0], p) != nullptr;
    tr_->end();
    return found;
  }

  bool insert(const Point<D>& p) {
    tr_->begin(Op::Insert);
    Node* path[kMaxLevels];
    locate_all(p, p, path);
    if (leaf_of(path[0], p)) {
      tr_->end();
      return false;
    }
    int h = random_height();
    while (levels() <= h) {
      Node* r = new_node(Point<D>{}, kCoordBits, levels());
      r->down = roots_.back();
      path[levels()] = r;
      roots_.push_back(r);
    }
    Node* below = nullptr;
    for (int lvl = 0; lvl <= h; ++lvl) below = insert_at(path[lvl], p, lvl, below);
    ++size_;
    tr_->end();
    return true;
  }

  bool erase(const Point<D>& p) {
    tr_->begin(Op::Erase);
    Node* path[kMaxLevels];
    locate_all(p, p, path);
    if (!leaf_of(path[0], p)) {
      tr_->end();
      return false;
    }
    // Top down, so no `down` pointer ever refers to a freed node.
    for (int lvl = levels() - 1; lvl >= 0; --lvl) {
      Node* n = path[lvl];
      Node* c = leaf_of(n, p);
      if (!c) continue;
      set_child(n, quadrant(p, n->k), nullptr);
      wr(n, offsetof(Node, k), 8);
      --n->nchild;
      free_node(c);
      if (n->nchild == 1 && n->parent) splice(n);
    }
    while (levels() > 1 && roots_.back()->nchild == 0) {
      free_node(roots_.back());
      roots_.pop_back();
    }
    --size_;
    tr_->end();
    return true;
  }

  // Reports every point inside `r`. Whole subtrees are reported without
  // per-point tests once their cell lies inside `r` grown by eps times its
  // longest side, so points within that margin may also be reported.
  //
  // Simplified from the paper: the skip levels are used to find the smallest
  // interesting cell containing the query box, and the search below it walks
  // level 0 directly instead of jumping between critical squares.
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
      Node* path[kMaxLevels];
      locate_all(a, b, path);
      range_visit(path[0], r, outer, count, out);
    }
    tr_->end();
    return count;
  }

  // Returns a point whose distance to q is at most (1 + eps) times the true
  // nearest distance.
  //
  // Simplified from the paper: the skip levels locate q to seed the search
  // with a nearby point, then a best-first search runs over level 0.
  std::optional<Point<D>> approx_nn(const Point<D>& q, double eps) {
    tr_->begin(Op::NN);
    if (size_ == 0) {
      tr_->end();
      return std::nullopt;
    }
    Node* path[kMaxLevels];
    locate_all(q, q, path);
    Node* s = path[0];
    while (!s->leaf()) {
      Node* next = nullptr;
      for (int i = 0; i < kFanout && !next; ++i) next = get_child(s, i);
      rd_head(next);
      s = next;
    }
    Point<D> best = s->corner;
    double best2 = dist2(q, best);
    const double f = (1 + eps) * (1 + eps);

    using Item = std::pair<double, Node*>;
    std::priority_queue<Item, std::vector<Item>, std::greater<Item>> pq;
    pq.push({0.0, roots_[0]});
    while (!pq.empty()) {
      auto [d2, n] = pq.top();
      pq.pop();
      if (d2 * f >= best2) break;
      for (int i = 0; i < kFanout; ++i) {
        Node* c = get_child(n, i);
        if (!c) continue;
        rd_head(c);
        if (c->leaf()) {
          double dd = dist2(q, c->corner);
          if (dd < best2) {
            best2 = dd;
            best = c->corner;
          }
        } else {
          double dd = dist2(q, cell_box(c->corner, c->k));
          if (dd * f < best2) pq.push({dd, c});
        }
      }
    }
    tr_->end();
    return best;
  }

  // Untraced traversal for dumps and tests. f(const Node&).
  template <class F>
  void for_each_node(F&& f) const {
    std::vector<const Node*> stack(roots_.begin(), roots_.end());
    while (!stack.empty()) {
      const Node* n = stack.back();
      stack.pop_back();
      f(*n);
      for (const Node* c : n->child)
        if (c) stack.push_back(c);
    }
  }

  // Untraced structural check. Returns false and fills *err on the first
  // violated invariant.
  bool check_invariants(std::string* err = nullptr) const {
    auto fail = [&](const char* msg) {
      if (err) *err = msg;
      return false;
    };
    std::size_t leaves0 = 0, total = 0;
    for (int lvl = 0; lvl < levels(); ++lvl) {
      const Node* r = roots_[static_cast<std::size_t>(lvl)];
      if (r->k != kCoordBits || r->parent) return fail("root is not the whole domain");
      if (lvl > 0 && r->down != roots_[static_cast<std::size_t>(lvl - 1)]) return fail("root down link");
      std::vector<const Node*> stack{r};
      while (!stack.empty()) {
        const Node* n = stack.back();
        stack.pop_back();
        ++total;
        if (n->level != lvl) return fail("level field");
        if (lvl == 0 ? n->down != nullptr : n->down == nullptr) return fail("down link presence");
        if (n->down && (n->down->corner != n->corner || n->down->k != n->k || n->down->level != lvl - 1))
          return fail("down link target");
        if (n->leaf()) {
          if (n->nchild != 0) return fail("leaf with children");
          if (lvl == 0) ++leaves0;
          continue;
        }
        int cnt = 0;
        for (int q = 0; q < kFanout; ++q) {
          const Node* c = n->child[static_cast<std::size_t>(q)];
          if (!c) continue;
          ++cnt;
          if (c->parent != n) return fail("parent pointer");
          if (c->k >= n->k) return fail("child not smaller than parent");
          if (!cell_contains(n->corner, n->k, c->corner) || quadrant(c->corner, n->k) != q)
            return fail("child in wrong quadrant");
          stack.push_back(c);
        }
        if (cnt != n->nchild) return fail("nchild count");
        if (n->parent && cnt < 2) return fail("uncompressed node");
      }
    }
    if (leaves0 != size_) return fail("size mismatch");
    if (total != nodes_) return fail("node count mismatch");
    return true;
  }

 private:
  // --- traced field access -------------------------------------------------
  void rd(const Node* n, std::size_t off, std::size_t bytes) const {
    tr_->touch(reinterpret_cast<const char*>(n) + off, static_cast<std::uint32_t>(bytes), n->id, n->level,
               Access::Read);
  }
  void wr(const Node* n, std::size_t off, std::size_t bytes) const {
    tr_->touch(reinterpret_cast<const char*>(n) + off, static_cast<std::uint32_t>(bytes), n->id, n->level,
               Access::Write);
  }
  // corner, k, level, nchild, id
  void rd_head(const Node* n) const { rd(n, 0, offsetof(Node, parent)); }
  Node* get_child(const Node* n, int q) const {
    rd(n, offsetof(Node, child) + static_cast<std::size_t>(q) * sizeof(Node*), sizeof(Node*));
    return n->child[static_cast<std::size_t>(q)];
  }
  void set_child(Node* n, int q, Node* c) {
    wr(n, offsetof(Node, child) + static_cast<std::size_t>(q) * sizeof(Node*), sizeof(Node*));
    n->child[static_cast<std::size_t>(q)] = c;
  }
  Node* get_parent(const Node* n) const {
    rd(n, offsetof(Node, parent), sizeof(Node*));
    return n->parent;
  }
  void set_parent(Node* n, Node* p) {
    wr(n, offsetof(Node, parent), sizeof(Node*));
    n->parent = p;
  }
  Node* get_down(const Node* n) const {
    rd(n, offsetof(Node, down), sizeof(Node*));
    return n->down;
  }

  Node* new_node(const Point<D>& corner, int k, int level) {
    Node* n = new (alloc_->alloc(sizeof(Node))) Node{};
    n->corner = corner;
    n->k = static_cast<std::uint8_t>(k);
    n->level = static_cast<std::uint8_t>(level);
    n->id = next_id_++;
    ++nodes_;
    tr_->touch(n, sizeof(Node), n->id, n->level, Access::Alloc);
    return n;
  }
  void free_node(Node* n) {
    tr_->touch(n, sizeof(Node), n->id, n->level, Access::Free);
    --nodes_;
    alloc_->free(n, sizeof(Node));
  }
  void destroy(Node* n) {
    std::vector<Node*> stack{n};
    while (!stack.empty()) {
      Node* x = stack.back();
      stack.pop_back();
      for (Node* c : x->child)
        if (c) stack.push_back(c);
      alloc_->free(x, sizeof(Node));
    }
  }

  // --- search ----------------------------------------------------------------
  // Deepest node reachable from n (within n's level) whose cell contains both
  // a and b. n's head must already have been read.
  Node* descend(Node* n, const Point<D>& a, const Point<D>& b) const {
    for (;;) {
      int q = quadrant(a, n->k);
      if (q != quadrant(b, n->k)) return n;
      Node* c = get_child(n, q);
      if (!c) return n;
      rd_head(c);
      if (c->leaf() || !cell_contains(c->corner, c->k, a) || !cell_contains(c->corner, c->k, b)) return n;
      n = c;
    }
  }

  // path[i] = smallest interesting cell of level i containing both a and b.
  void locate_all(const Point<D>& a, const Point<D>& b, Node** path) const {
    Node* n = roots_.back();
    rd_head(n);
    for (int lvl = levels() - 1;; --lvl) {
      n = descend(n, a, b);
      path[lvl] = n;
      if (lvl == 0) break;
      n = get_down(n);
      rd_head(n);
    }
  }

  // The leaf holding p directly under n, or null.
  Node* leaf_of(Node* n, const Point<D>& p) const {
    Node* c = get_child(n, quadrant(p, n->k));
    if (!c) return nullptr;
    rd_head(c);
    return c->leaf() && c->corner == p ? c : nullptr;
  }

  // --- update ----------------------------------------------------------------
  int random_height() {
    int h = std::countr_one(rng_());
    return h < kMaxLevels - 1 ? h : kMaxLevels - 1;
  }

  // Inserts p into one level. n is the deepest stored cell of level lvl containing p, found by locate_all.
  // leaf_below is p's leaf one level down (nullptr at level 0). Returns p's new leaf.
  //
  // If p's slot in n holds something p is not inside, a new cell m is spliced in to separate them. Example, n = root
  // (k = 4), p = (5,5), occupant N1 (k = 2, covers 0..3): m = (k = 3, covers 0..7) is placed between them.
  //
  //   before: n -q0-> N1          after: n -q0-> m -q0-> N1
  //                                                -q3-> leaf(5,5)
  Node* insert_at(Node* n, const Point<D>& p, int lvl, Node* leaf_below) {
    int q = quadrant(p, n->k);
    Node* c = get_child(n, q);
    // Writes to a new node are not traced: its Alloc event already covers all its bytes.
    Node* leaf = new_node(p, 0, lvl);
    leaf->down = leaf_below;
    // Empty slot: hang the leaf under n.
    if (!c) {
      leaf->parent = n;
      set_child(n, q, leaf);
      wr(n, offsetof(Node, k), 8);  // nchild
      ++n->nchild;
      return leaf;
    }
    // Occupied slot: the occupant c does not contain p (else descend would have entered it). They share n's
    // quadrant, so m, the smallest cell holding both, becomes a new interesting cell between n and c. The cells
    // between m and n have one non-empty quadrant and stay compressed away.
    rd_head(c);
    int k = enclosing_k(c->corner, p);
    Node* m = new_node(align(p, k), k, lvl);
    m->parent = n;
    m->child[static_cast<std::size_t>(quadrant(c->corner, k))] = c;
    m->child[static_cast<std::size_t>(quadrant(p, k))] = leaf;
    m->nchild = 2;
    leaf->parent = m;
    set_parent(c, m);
    set_child(n, q, m);  // replaces c, so n->nchild is unchanged
    if (lvl > 0) {
      // The same cell one level down is an ancestor of p's leaf there; climb until the side is k.
      Node* d = get_parent(leaf_below);
      rd_head(d);
      while (d->k < k) {
        d = get_parent(d);
        rd_head(d);
      }
      assert(d->k == k);
      m->down = d;
    }
    return leaf;
  }

  // Removes a non-root node left with a single child.
  void splice(Node* n) {
    Node* only = nullptr;
    for (int i = 0; i < kFanout && !only; ++i) only = get_child(n, i);
    Node* par = get_parent(n);
    rd_head(par);
    set_child(par, quadrant(n->corner, par->k), only);
    set_parent(only, par);
    free_node(n);
  }

  // --- range -------------------------------------------------------------------
  void report(Node* leaf, std::size_t& count, std::vector<Point<D>>* out) const {
    ++count;
    if (out) out->push_back(leaf->corner);
  }
  void report_all(Node* n, std::size_t& count, std::vector<Point<D>>* out) const {
    for (int q = 0; q < kFanout; ++q) {
      Node* c = get_child(n, q);
      if (!c) continue;
      rd_head(c);
      if (c->leaf())
        report(c, count, out);
      else
        report_all(c, count, out);
    }
  }
  void range_visit(Node* n, const Box<D>& r, const Box<D>& outer, std::size_t& count,
                   std::vector<Point<D>>* out) const {
    const std::int64_t half = std::int64_t{1} << (n->k - 1);
    for (int q = 0; q < kFanout; ++q) {
      Box<D> qb;
      for (int d = 0; d < D; ++d) {
        qb.lo[d] = static_cast<std::int64_t>(n->corner[d]) + ((q >> d) & 1) * half;
        qb.hi[d] = qb.lo[d] + half - 1;
      }
      if (box_disjoint(qb, r)) continue;
      Node* c = get_child(n, q);
      if (!c) continue;
      rd_head(c);
      if (c->leaf()) {
        if (box_contains(r, c->corner)) report(c, count, out);
        continue;
      }
      Box<D> cb = cell_box(c->corner, c->k);
      if (box_disjoint(cb, r)) continue;
      if (box_inside(outer, cb))
        report_all(c, count, out);
      else
        range_visit(c, r, outer, count, out);
    }
  }

  NodeAllocator* alloc_;
  Tracer* tr_;
  std::mt19937_64 rng_;
  std::vector<Node*> roots_;  // roots_[i] is the root of level i
  std::size_t size_ = 0;
  std::size_t nodes_ = 0;
  std::uint32_t next_id_ = 0;
};

}  // namespace sqt
