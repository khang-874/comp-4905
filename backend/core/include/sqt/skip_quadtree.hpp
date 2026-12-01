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
// Node fields are private. Operation code reaches them only through Mem, which reports every read and write to
// the Tracer (see tracer.hpp), so a field cannot be touched without being traced.

#include <array>
#include <cassert>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <queue>
#include <random>
#include <string>
#include <unordered_set>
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

  // The first 16 bytes of a node (24 when D == 3, with padding): what a search needs to decide whether to go on.
  struct Head {
    Point<D> corner;
    std::uint8_t k;        // log2 of the cell side; 0 for a leaf
    std::uint8_t level;    // skip level
    std::uint16_t nchild;  // non-null children
    std::uint32_t id;      // stable id for tracing and drawing

    bool leaf() const { return k == 0; }
  };

 private:
  class Mem;

 public:
  // 64 bytes for D == 2: one cache line when the allocator aligns it.
  // The fields are private; only Mem (traced) can reach them. The raw_* getters are untraced and are for dumps and
  // tests, never for operation code.
  class Node {
   public:
    const Point<D>& raw_corner() const { return h_.corner; }
    std::uint8_t raw_k() const { return h_.k; }
    std::uint8_t raw_level() const { return h_.level; }
    std::uint16_t raw_nchild() const { return h_.nchild; }
    std::uint32_t raw_id() const { return h_.id; }
    bool raw_leaf() const { return h_.leaf(); }
    const Node* raw_parent() const { return parent_; }
    const Node* raw_down() const { return down_; }
    const std::array<Node*, kFanout>& raw_children() const { return child_; }

   private:
    friend class Mem;
    Head h_;
    Node* parent_;
    Node* down_;
    std::array<Node*, kFanout> child_;
  };

  // `alloc` decides where nodes land; `tracer` sees every node access; `seed` fixes the coin flips that pick heights.
  // Level 0 starts as one empty root covering the whole domain.
  SkipQuadtree(NodeAllocator& alloc, Tracer& tracer, std::uint64_t seed = 1)
      : mem_(alloc, tracer), tr_(&tracer), rng_(seed) {
    roots_.push_back(mem_.new_node(Point<D>{}, kCoordBits, 0));
  }
  SkipQuadtree(const SkipQuadtree&) = delete;
  SkipQuadtree& operator=(const SkipQuadtree&) = delete;
  ~SkipQuadtree() {
    for (Node* r : roots_) mem_.destroy(r);
  }

  std::size_t size() const { return size_; }
  int levels() const { return static_cast<int>(roots_.size()); }
  std::size_t node_count() const { return mem_.nodes(); }
  const Node* root(int level) const { return roots_[static_cast<std::size_t>(level)]; }

  // Locates p on every level (the top-down skip search) and checks the level-0 leaf. Read-only.
  bool contains(const Point<D>& p) {
    tr_->begin(Op::Locate);
    Node* path[kMaxLevels];
    locate_all(p, p, path);
    bool found = leaf_of(path[0], p) != nullptr;
    tr_->end();
    return found;
  }

  // Returns false if p is already present. Otherwise draws a height h, adds the missing top levels (empty roots
  // linked by `down`), and inserts a leaf for p on levels 0..h, bottom up so each leaf can link to the one below.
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
      Node* r = mem_.new_node(Point<D>{}, kCoordBits, levels());
      mem_.init_down(r, roots_.back());
      path[levels()] = r;
      roots_.push_back(r);
    }
    Node* below = nullptr;
    for (int lvl = 0; lvl <= h; ++lvl) below = insert_at(path[lvl], p, lvl, below);
    ++size_;
    tr_->end();
    return true;
  }

  // Returns false if p is absent. Removes p's leaf from every level that has one, then drops empty top levels.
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
      mem_.set_child(n, quadrant(p, mem_.known(n).k), nullptr);
      mem_.add_nchild(n, -1);
      mem_.free_node(c);
      if (mem_.known(n).nchild == 1 && mem_.parent(n)) splice(n);
    }
    while (levels() > 1 && mem_.head(roots_.back()).nchild == 0) {
      mem_.free_node(roots_.back());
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

  // The paper's range query region (Section 5): a ball with centre c and radius r, and a ring around it,
  // the points at distance in (r, (1 + eps) * r], that may also be reported. Every point within r is reported;
  // no point farther than (1 + eps) * r is. A cell is "out" if it misses the ball, "in" if it lies inside the
  // ball grown by eps * r (its points are reported without testing), and "stabbing" otherwise.
  //
  // This changes only the region. The search is the same as approx_range: the skip levels find the smallest
  // interesting cell containing the ball's bounding box and the search below it walks level 0. The paper's
  // critical-square search over the skip levels is not implemented here.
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
      Node* path[kMaxLevels];
      locate_all(a, b, path);
      ball_visit(path[0], c, r * r, grown * grown, count, out);
    }
    tr_->end();
    return count;
  }

  // The paper's range query (Section 5) with its region and its search. The result is the same as
  // approx_range_ball. The critical squares (stabbing cells whose children each cover less of the ball than
  // they do) are found on the top level first, then level by level: the critical squares ("green") and the first
  // cell of each run of cells that cover the same part of the ball ("red") of level i + 1 are carried to level i
  // through the down links. The search of level i starts at the green cells and turns back at the red ones, so it
  // looks at O(1) cells per critical square on each level. On level 0, the points under the in-cells that are
  // children of the critical squares are reported.
  //
  // The marks are kept in small tables local to the query, not in the nodes, so a node stays 64 bytes. Reads of
  // those tables are not reported to the tracer; reads of the tree are. `critical` receives the (corner, k) of
  // the critical squares of level 0, for the tests.
  std::size_t approx_range_ball_critical(const Point<D>& c, double r, double eps, std::vector<Point<D>>* out = nullptr,
                                         std::vector<std::pair<Point<D>, int>>* critical = nullptr) {
    tr_->begin(Op::Range);
    std::size_t count = 0;
    if (size_ > 0 && r >= 0) {
      const double grown = (1 + eps) * r;
      const Ball ball{c, r * r, grown * grown};
      Node* root = roots_.back();
      const Head& hr = mem_.head(root);
      const Box<D> rb = cell_box(hr.corner, hr.k);
      if (dist2(c, rb) <= ball.r2) {
        if (far_dist2(c, rb) <= ball.outer2) {
          report_all(roots_[0], count, out);  // the whole domain lies inside the grown ball
        } else {
          std::vector<Node*> green, red, start;
          std::unordered_set<Node*> init_red, seen;
          find_critical(root, ball, init_red, seen, green, red, count, out, critical);
          for (int lvl = levels() - 2; lvl >= 0; --lvl) {
            start.clear();
            init_red.clear();
            seen.clear();
            for (Node* g : green) {
              Node* d = mem_.down(g);
              mem_.head(d);
              start.push_back(d);
            }
            for (Node* x : red) init_red.insert(mem_.down(x));
            green.clear();
            red.clear();
            for (Node* g : start) find_critical(g, ball, init_red, seen, green, red, count, out, critical);
          }
        }
      }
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
    while (!mem_.known(s).leaf()) {
      Node* next = nullptr;
      for (int i = 0; i < kFanout && !next; ++i) next = mem_.child(s, i);
      mem_.head(next);
      s = next;
    }
    Point<D> best = mem_.known(s).corner;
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
        Node* c = mem_.child(n, i);
        if (!c) continue;
        const Head& h = mem_.head(c);
        if (h.leaf()) {
          double dd = dist2(q, h.corner);
          if (dd < best2) {
            best2 = dd;
            best = h.corner;
          }
        } else {
          double dd = dist2(q, cell_box(h.corner, h.k));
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
      for (const Node* c : n->raw_children())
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
      if (r->raw_k() != kCoordBits || r->raw_parent()) return fail("root is not the whole domain");
      if (lvl > 0 && r->raw_down() != roots_[static_cast<std::size_t>(lvl - 1)]) return fail("root down link");
      std::vector<const Node*> stack{r};
      while (!stack.empty()) {
        const Node* n = stack.back();
        stack.pop_back();
        ++total;
        if (n->raw_level() != lvl) return fail("level field");
        if (lvl == 0 ? n->raw_down() != nullptr : n->raw_down() == nullptr) return fail("down link presence");
        const Node* dn = n->raw_down();
        if (dn && (dn->raw_corner() != n->raw_corner() || dn->raw_k() != n->raw_k() || dn->raw_level() != lvl - 1))
          return fail("down link target");
        if (n->raw_leaf()) {
          if (n->raw_nchild() != 0) return fail("leaf with children");
          if (lvl == 0) ++leaves0;
          continue;
        }
        int cnt = 0;
        for (int q = 0; q < kFanout; ++q) {
          const Node* c = n->raw_children()[static_cast<std::size_t>(q)];
          if (!c) continue;
          ++cnt;
          if (c->raw_parent() != n) return fail("parent pointer");
          if (c->raw_k() >= n->raw_k()) return fail("child not smaller than parent");
          if (!cell_contains(n->raw_corner(), n->raw_k(), c->raw_corner()) ||
              quadrant(c->raw_corner(), n->raw_k()) != q)
            return fail("child in wrong quadrant");
          stack.push_back(c);
        }
        if (cnt != n->raw_nchild()) return fail("nchild count");
        if (n->raw_parent() && cnt < 2) return fail("uncompressed node");
      }
    }
    if (leaves0 != size_) return fail("size mismatch");
    if (total != mem_.nodes()) return fail("node count mismatch");
    return true;
  }

 private:
  // --- traced field access -------------------------------------------------
  // The only code that touches node fields. Each method reports what it reads or writes to the tracer.
  class Mem {
   public:
    Mem(NodeAllocator& alloc, Tracer& tracer) : alloc_(&alloc), tr_(&tracer) {}

    // Reads corner, k, level, nchild and id: everything before `parent`.
    const Head& head(const Node* n) const {
      rd(n, 0, offsetof(Node, parent_));
      return n->h_;
    }
    // The head of a node whose head this operation has already read. Untraced.
    const Head& known(const Node* n) const { return n->h_; }

    Node* child(const Node* n, int q) const {
      rd(n, offsetof(Node, child_) + static_cast<std::size_t>(q) * sizeof(Node*), sizeof(Node*));
      return n->child_[static_cast<std::size_t>(q)];
    }
    void set_child(Node* n, int q, Node* c) {
      wr(n, offsetof(Node, child_) + static_cast<std::size_t>(q) * sizeof(Node*), sizeof(Node*));
      n->child_[static_cast<std::size_t>(q)] = c;
    }
    Node* parent(const Node* n) const {
      rd(n, offsetof(Node, parent_), sizeof(Node*));
      return n->parent_;
    }
    void set_parent(Node* n, Node* p) {
      wr(n, offsetof(Node, parent_), sizeof(Node*));
      n->parent_ = p;
    }
    Node* down(const Node* n) const {
      rd(n, offsetof(Node, down_), sizeof(Node*));
      return n->down_;
    }
    // One 8-byte write at k, which covers nchild.
    void add_nchild(Node* n, int delta) {
      wr(n, offsetof(Head, k), 8);
      n->h_.nchild = static_cast<std::uint16_t>(n->h_.nchild + delta);
    }

    // A new node is reported by its Alloc event, which covers all its bytes, so setting up a node that was just
    // created is not traced.
    void init_parent(Node* fresh, Node* p) { fresh->parent_ = p; }
    void init_down(Node* fresh, Node* d) { fresh->down_ = d; }
    void init_child(Node* fresh, int q, Node* c) {
      fresh->child_[static_cast<std::size_t>(q)] = c;
      ++fresh->h_.nchild;
    }

    Node* new_node(const Point<D>& corner, int k, int level) {
      Node* n = new (alloc_->alloc(sizeof(Node))) Node{};
      n->h_.corner = corner;
      n->h_.k = static_cast<std::uint8_t>(k);
      n->h_.level = static_cast<std::uint8_t>(level);
      n->h_.id = next_id_++;
      ++nodes_;
      tr_->touch(n, sizeof(Node), n->h_.id, n->h_.level, Access::Alloc);
      return n;
    }
    void free_node(Node* n) {
      tr_->touch(n, sizeof(Node), n->h_.id, n->h_.level, Access::Free);
      --nodes_;
      alloc_->free(n, sizeof(Node));
    }
    // Frees a whole subtree without tracing, for teardown.
    void destroy(Node* n) {
      std::vector<Node*> stack{n};
      while (!stack.empty()) {
        Node* x = stack.back();
        stack.pop_back();
        for (Node* c : x->child_)
          if (c) stack.push_back(c);
        alloc_->free(x, sizeof(Node));
      }
    }

    std::size_t nodes() const { return nodes_; }

   private:
    void rd(const Node* n, std::size_t off, std::size_t bytes) const {
      tr_->touch(reinterpret_cast<const char*>(n) + off, static_cast<std::uint32_t>(bytes), n->h_.id, n->h_.level,
                 Access::Read);
    }
    void wr(const Node* n, std::size_t off, std::size_t bytes) const {
      tr_->touch(reinterpret_cast<const char*>(n) + off, static_cast<std::uint32_t>(bytes), n->h_.id, n->h_.level,
                 Access::Write);
    }

    NodeAllocator* alloc_;
    Tracer* tr_;
    std::size_t nodes_ = 0;
    std::uint32_t next_id_ = 0;
  };

  // --- search ----------------------------------------------------------------
  // A cell is "interesting" if its points fall in at least two quadrants; only those (and leaves) are stored.
  // `descend` stops at the last stored cell that still contains the whole query (a and b), so a point query
  // (a == b) ends at the cell whose child slot for p is the only place p can be.
  // Deepest node reachable from n (within n's level) whose cell contains both
  // a and b. n's head must already have been read.
  Node* descend(Node* n, const Point<D>& a, const Point<D>& b) const {
    for (;;) {
      const int k = mem_.known(n).k;
      int q = quadrant(a, k);
      if (q != quadrant(b, k)) return n;
      Node* c = mem_.child(n, q);
      if (!c) return n;
      const Head& h = mem_.head(c);
      if (h.leaf() || !cell_contains(h.corner, h.k, a) || !cell_contains(h.corner, h.k, b)) return n;
      n = c;
    }
  }

  // path[i] = smallest interesting cell of level i containing both a and b.
  // Starts at the top root and, after each level, follows `down` to the same cell one level lower, so the search
  // on level i starts next to the answer instead of at the root. path must hold levels() entries.
  void locate_all(const Point<D>& a, const Point<D>& b, Node** path) const {
    Node* n = roots_.back();
    mem_.head(n);
    for (int lvl = levels() - 1;; --lvl) {
      n = descend(n, a, b);
      path[lvl] = n;
      if (lvl == 0) break;
      n = mem_.down(n);
      mem_.head(n);
    }
  }

  // The leaf holding p directly under n, or null.
  Node* leaf_of(Node* n, const Point<D>& p) const {
    Node* c = mem_.child(n, quadrant(p, mem_.known(n).k));
    if (!c) return nullptr;
    const Head& h = mem_.head(c);
    return h.leaf() && h.corner == p ? c : nullptr;
  }

  // --- update ----------------------------------------------------------------
  // Number of fair coin flips that come up heads before the first tails (countr_one of random bits), so a point
  // reaches level h with probability 2^-h. Capped at the top allowed level.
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
    int q = quadrant(p, mem_.known(n).k);
    Node* c = mem_.child(n, q);
    // Writes to a new node are not traced: its Alloc event already covers all its bytes.
    Node* leaf = mem_.new_node(p, 0, lvl);
    mem_.init_down(leaf, leaf_below);
    // Empty slot: hang the leaf under n.
    if (!c) {
      mem_.init_parent(leaf, n);
      mem_.set_child(n, q, leaf);
      mem_.add_nchild(n, 1);
      return leaf;
    }
    // Occupied slot: the occupant c does not contain p (else descend would have entered it). They share n's
    // quadrant, so m, the smallest cell holding both, becomes a new interesting cell between n and c. The cells
    // between m and n have one non-empty quadrant and stay compressed away.
    const Point<D> c_corner = mem_.head(c).corner;
    int k = enclosing_k(c_corner, p);
    Node* m = mem_.new_node(align(p, k), k, lvl);
    mem_.init_parent(m, n);
    mem_.init_child(m, quadrant(c_corner, k), c);
    mem_.init_child(m, quadrant(p, k), leaf);
    mem_.init_parent(leaf, m);
    mem_.set_parent(c, m);
    mem_.set_child(n, q, m);  // replaces c, so n's child count is unchanged
    if (lvl > 0) {
      // The same cell one level down is an ancestor of p's leaf there; climb until the side is k.
      Node* d = mem_.parent(leaf_below);
      while (mem_.head(d).k < k) d = mem_.parent(d);
      assert(mem_.known(d).k == k);
      mem_.init_down(m, d);
    }
    return leaf;
  }

  // Removes a non-root node left with a single child: the child takes its place under the parent (compression).
  // Needs `parent` links, which the compact variants avoid storing.
  void splice(Node* n) {
    Node* only = nullptr;
    for (int i = 0; i < kFanout && !only; ++i) only = mem_.child(n, i);
    Node* par = mem_.parent(n);
    const Head& hp = mem_.head(par);
    mem_.set_child(par, quadrant(mem_.known(n).corner, hp.k), only);
    mem_.set_parent(only, par);
    mem_.free_node(n);
  }

  // --- range -------------------------------------------------------------------
  // Counts a leaf and, if the caller wants them, copies its point. Leaf heads are already read, so no tracing here.
  void report(Node* leaf, std::size_t& count, std::vector<Point<D>>* out) const {
    ++count;
    if (out) out->push_back(mem_.known(leaf).corner);
  }
  // Reports every leaf under n with no per-point test (the whole cell is known to be inside the region).
  void report_all(Node* n, std::size_t& count, std::vector<Point<D>>* out) const {
    for (int q = 0; q < kFanout; ++q) {
      Node* c = mem_.child(n, q);
      if (!c) continue;
      if (mem_.head(c).leaf())
        report(c, count, out);
      else
        report_all(c, count, out);
    }
  }
  // Walks level 0 below n for a box query. r is the exact box, outer is r grown by the eps margin: a cell inside
  // `outer` is reported whole, a cell outside r is skipped, anything else is searched. n's head must be read.
  void range_visit(Node* n, const Box<D>& r, const Box<D>& outer, std::size_t& count,
                   std::vector<Point<D>>* out) const {
    const Head& hn = mem_.known(n);
    const std::int64_t half = std::int64_t{1} << (hn.k - 1);
    for (int q = 0; q < kFanout; ++q) {
      Box<D> qb;
      for (int d = 0; d < D; ++d) {
        qb.lo[d] = static_cast<std::int64_t>(hn.corner[d]) + ((q >> d) & 1) * half;
        qb.hi[d] = qb.lo[d] + half - 1;
      }
      if (box_disjoint(qb, r)) continue;
      Node* c = mem_.child(n, q);
      if (!c) continue;
      const Head& h = mem_.head(c);
      if (h.leaf()) {
        if (box_contains(r, h.corner)) report(c, count, out);
        continue;
      }
      Box<D> cb = cell_box(h.corner, h.k);
      if (box_disjoint(cb, r)) continue;
      if (box_inside(outer, cb))
        report_all(c, count, out);
      else
        range_visit(c, r, outer, count, out);
    }
  }

  // Same walk as range_visit for a ball: r2 is the squared radius, outer2 the squared grown radius.
  void ball_visit(Node* n, const Point<D>& c, double r2, double outer2, std::size_t& count,
                  std::vector<Point<D>>* out) const {
    const Head& hn = mem_.known(n);
    const std::int64_t half = std::int64_t{1} << (hn.k - 1);
    for (int q = 0; q < kFanout; ++q) {
      Box<D> qb;
      for (int d = 0; d < D; ++d) {
        qb.lo[d] = static_cast<std::int64_t>(hn.corner[d]) + ((q >> d) & 1) * half;
        qb.hi[d] = qb.lo[d] + half - 1;
      }
      if (dist2(c, qb) > r2) continue;
      Node* ch = mem_.child(n, q);
      if (!ch) continue;
      const Head& h = mem_.head(ch);
      if (h.leaf()) {
        if (dist2(c, h.corner) <= r2) report(ch, count, out);
        continue;
      }
      Box<D> cb = cell_box(h.corner, h.k);
      if (dist2(c, cb) > r2) continue;
      if (far_dist2(c, cb) <= outer2)
        report_all(ch, count, out);
      else
        ball_visit(ch, c, r2, outer2, count, out);
    }
  }

  using Ball = sqt::Ball<D>;
  // A child of a cell seen by find_critical, classified against the query ball.
  struct Kid {
    Node* n;
    Box<D> box;
    Point<D> corner;
    int kind;  // 0 leaf, 1 out (misses the ball), 2 in (inside the grown ball), 3 stabbing
  };

  // p is a stabbing cell whose head has been read. Follows the run of cells that cover the same part of the ball
  // down to its last cell, a critical square, and starts a new run at each stabbing child of that square. Turns
  // back at the cells in init_red. On level 0, a critical square reports its leaves inside the ball and the
  // points under its in-cell children.
  void find_critical(Node* p, const Ball& b, const std::unordered_set<Node*>& init_red, std::unordered_set<Node*>& seen,
                     std::vector<Node*>& green, std::vector<Node*>& red, std::size_t& count, std::vector<Point<D>>* out,
                     std::vector<std::pair<Point<D>, int>>* critical) const {
    if (!seen.insert(p).second) return;
    const Head& hp = mem_.known(p);
    const Box<D> pb = cell_box(hp.corner, hp.k);
    std::array<Kid, kFanout> kids;
    int nk = 0;
    const std::int64_t half = std::int64_t{1} << (hp.k - 1);
    for (int q = 0; q < kFanout; ++q) {
      // A quadrant that misses the ball holds only out-cells; they need no read.
      Box<D> qb;
      for (int d = 0; d < D; ++d) {
        qb.lo[d] = static_cast<std::int64_t>(hp.corner[d]) + ((q >> d) & 1) * half;
        qb.hi[d] = qb.lo[d] + half - 1;
      }
      if (dist2(b.c, qb) > b.r2) continue;
      Node* ch = mem_.child(p, q);
      if (!ch) continue;
      const Head& h = mem_.head(ch);
      Kid& k = kids[static_cast<std::size_t>(nk++)];
      k.n = ch;
      k.corner = h.corner;
      if (h.leaf()) {
        k.kind = 0;
      } else {
        k.box = cell_box(h.corner, h.k);
        k.kind = dist2(b.c, k.box) > b.r2 ? 1 : (far_dist2(b.c, k.box) <= b.outer2 ? 2 : 3);
      }
    }
    for (int i = 0; i < nk; ++i) {
      Kid& k = kids[static_cast<std::size_t>(i)];
      if (k.kind == 3 && covers_same_part(pb, k.box, b)) {  // p is not critical: the run goes on
        if (!init_red.count(k.n)) find_critical(k.n, b, init_red, seen, green, red, count, out, critical);
        return;
      }
    }
    green.push_back(p);
    if (hp.level == 0) {
      if (critical) critical->push_back({hp.corner, hp.k});
      for (int i = 0; i < nk; ++i) {
        Kid& k = kids[static_cast<std::size_t>(i)];
        if (k.kind == 0 && dist2(b.c, k.corner) <= b.r2)
          report(k.n, count, out);
        else if (k.kind == 2)
          report_all(k.n, count, out);
      }
    }
    for (int i = 0; i < nk; ++i) {
      Kid& k = kids[static_cast<std::size_t>(i)];
      if (k.kind != 3) continue;
      red.push_back(k.n);
      if (!init_red.count(k.n)) find_critical(k.n, b, init_red, seen, green, red, count, out, critical);
    }
  }

  Mem mem_;  // the only path to node fields
  Tracer* tr_;
  std::mt19937_64 rng_;
  std::vector<Node*> roots_;  // roots_[i] is the root of level i
  std::size_t size_ = 0;
};

}  // namespace sqt
