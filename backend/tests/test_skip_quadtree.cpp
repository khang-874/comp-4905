// Randomized tests: every operation is compared with a brute-force point set.

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <map>
#include <random>
#include <set>
#include <string>
#include <vector>

#include "sqt/compact32_quadtree.hpp"
#include "sqt/compact_quadtree.hpp"
#include "sqt/skip_quadtree.hpp"
#include "sqt/workload.hpp"

using namespace sqt;

static int failures = 0;

#define CHECK(cond, ...)                               \
  do {                                                 \
    if (!(cond)) {                                     \
      std::printf("FAIL %s:%d: ", __FILE__, __LINE__); \
      std::printf(__VA_ARGS__);                        \
      std::printf("\n");                               \
      if (++failures > 20) std::exit(1);               \
    }                                                  \
  } while (0)

template <template <int, class> class TreeT, int D, class Tracer>
static void run(const std::string& variant, const std::string& dist, const std::string& alloc_name, std::size_t n,
                std::uint64_t seed, double dead_frac = 0.5) {
  using Tree = TreeT<D, Tracer>;
  auto alloc = make_allocator(alloc_name, sizeof(typename Tree::Node), 4 * n, seed);
  Tracer tracer;
  Tree tree(*alloc, tracer, seed);
  // A tombstone tree rebuilds when many leaves are dead: a small floor so that the tests cross the threshold.
  if constexpr (requires { tree.set_rebuild_threshold(0.5); }) tree.set_rebuild_threshold(dead_frac, 4);
  std::set<Point<D>> ref;
  std::mt19937_64 rng(seed * 7919);
  std::string err;
  const std::string tag_text = variant + "/" + dist;
  const char* tag = tag_text.c_str();

  auto pts = generate_points<D>(dist, n, seed);
  CHECK(pts.size() == n, "%s: generator returned %zu points", tag, pts.size());
  for (const auto& p : pts) CHECK(tree.insert(p) == ref.insert(p).second, "%s: insert disagrees", tag);
  CHECK(tree.size() == ref.size(), "%s: size %zu vs %zu", tag, tree.size(), ref.size());
  CHECK(tree.check_invariants(&err), "%s: after insert: %s", tag, err.c_str());
  if constexpr (requires { tree.relayout(); }) {
    tree.relayout();
    CHECK(tree.size() == ref.size(), "%s: size after relayout", tag);
    CHECK(tree.check_invariants(&err), "%s: after relayout: %s", tag, err.c_str());
  }

  for (const auto& p : pts) CHECK(tree.contains(p), "%s: stored point not found", tag);
  for (const auto& q : generate_queries<D>("uniform", pts, 2000, seed + 1))
    CHECK(tree.contains(q) == (ref.count(q) > 0), "%s: contains disagrees", tag);

  std::vector<Point<D>> all(ref.begin(), ref.end());
  for (double eps : {0.0, 0.1, 0.5}) {
    for (int i = 0; i < 60; ++i) {
      // Mix boxes around stored points with boxes anywhere, at several sizes.
      Point<D> c = i % 2 ? all[rng() % all.size()] : generate_queries<D>("uniform", pts, 1, rng())[0];
      double frac = std::pow(10.0, -static_cast<double>(i % 5));
      Box<D> r = box_around<D>(c, frac);
      Box<D> outer = r;
      std::int64_t side = r.hi[0] - r.lo[0] + 1;
      for (int d = 0; d < D; ++d) {
        outer.lo[d] -= static_cast<std::int64_t>(eps * static_cast<double>(side));
        outer.hi[d] += static_cast<std::int64_t>(eps * static_cast<double>(side));
      }
      std::vector<Point<D>> got;
      std::size_t cnt = tree.approx_range(r, eps, &got);
      CHECK(cnt == got.size(), "%s: range count mismatch", tag);
      std::set<Point<D>> gs(got.begin(), got.end());
      CHECK(gs.size() == got.size(), "%s: range reported a point twice", tag);
      std::size_t inside = 0;
      for (const auto& p : all) {
        if (box_contains(r, p)) {
          ++inside;
          CHECK(gs.count(p), "%s: range missed a point (eps %.1f)", tag, eps);
        }
      }
      for (const auto& p : got) CHECK(box_contains(outer, p), "%s: range reported a far point (eps %.1f)", tag, eps);
      if (eps == 0.0) CHECK(cnt == inside, "%s: exact range count %zu vs %zu", tag, cnt, inside);
    }
    if constexpr (requires { tree.approx_range_ball(Point<D>{}, 1.0, eps); }) {
      for (int i = 0; i < 60; ++i) {
        Point<D> c = i % 2 ? all[rng() % all.size()] : generate_queries<D>("uniform", pts, 1, rng())[0];
        const Box<D> bb = box_around<D>(c, std::pow(10.0, -static_cast<double>(i % 5)));
        const double rad = 0.5 * static_cast<double>(bb.hi[0] - bb.lo[0] + 1);
        const double grown = (1 + eps) * rad;
        std::vector<Point<D>> got;
        std::size_t cnt = tree.approx_range_ball(c, rad, eps, &got);
        CHECK(cnt == got.size(), "%s: ball count mismatch", tag);
        std::set<Point<D>> gs(got.begin(), got.end());
        CHECK(gs.size() == got.size(), "%s: ball reported a point twice", tag);
        std::size_t inside = 0;
        for (const auto& p : all) {
          if (dist2(c, p) <= rad * rad) {
            ++inside;
            CHECK(gs.count(p), "%s: ball missed a point (eps %.1f)", tag, eps);
          }
        }
        for (const auto& p : got)
          CHECK(dist2(c, p) <= grown * grown * (1 + 1e-9), "%s: ball reported a far point (eps %.1f)", tag, eps);
        if (eps == 0.0) CHECK(cnt == inside, "%s: exact ball count %zu vs %zu", tag, cnt, inside);
      }
      for (int i = 0; i < 60; ++i) {
        Point<D> c = i % 2 ? all[rng() % all.size()] : generate_queries<D>("uniform", pts, 1, rng())[0];
        const Box<D> bb = box_around<D>(c, std::pow(10.0, -static_cast<double>(i % 5)));
        const double rad = 0.5 * static_cast<double>(bb.hi[0] - bb.lo[0] + 1);
        const double grown = (1 + eps) * rad, r2 = rad * rad, outer2 = grown * grown;
        std::vector<Point<D>> got;
        std::vector<std::pair<Point<D>, int>> crit;
        std::size_t cnt = tree.approx_range_ball_critical(c, rad, eps, &got, &crit);
        CHECK(cnt == got.size(), "%s: critical-square count mismatch", tag);
        std::set<Point<D>> gs(got.begin(), got.end());
        CHECK(gs.size() == got.size(), "%s: critical-square query reported a point twice", tag);
        std::size_t inside = 0;
        for (const auto& p : all) {
          if (dist2(c, p) <= r2) {
            ++inside;
            CHECK(gs.count(p), "%s: critical-square query missed a point (eps %.1f)", tag, eps);
          }
        }
        for (const auto& p : got)
          CHECK(dist2(c, p) <= outer2 * (1 + 1e-9), "%s: critical-square query reported a far point (eps %.1f)", tag,
                eps);
        if (eps == 0.0) CHECK(cnt == inside, "%s: exact critical-square count %zu vs %zu", tag, cnt, inside);

        // The critical squares of level 0 found through the skip levels must be the ones a direct search of
        // level 0 finds: stabbing cells that have no stabbing child holding all of their part of the ball.
        auto stabbing = [&](const Box<D>& b) { return dist2(c, b) <= r2 && far_dist2(c, b) > outer2; };
        auto same_part = [&](const Box<D>& p, const Box<D>& ch) {
          for (int d = 0; d < D; ++d) {
            if (ch.lo[d] > p.lo[d]) {
              Box<D> sl = p;
              sl.hi[d] = ch.lo[d] - 1;
              if (dist2(c, sl) <= r2) return false;
            }
            if (ch.hi[d] < p.hi[d]) {
              Box<D> sl = p;
              sl.lo[d] = ch.hi[d] + 1;
              if (dist2(c, sl) <= r2) return false;
            }
          }
          return true;
        };
        // Every node of every level, with its children as ids; the baseline hands out pointers, the others refs.
        struct Info {
          int level, k;
          bool leaf;
          Point<D> corner;
          std::vector<std::uint32_t> kids;
        };
        std::map<std::uint32_t, Info> nodes;
        tree.for_each_node([&](const auto& n) {
          Info in{n.raw_level(), n.raw_k(), n.raw_leaf(), n.raw_corner(), {}};
          if constexpr (requires { n.raw_children(); }) {
            for (const auto* ch : n.raw_children())
              if (ch) in.kids.push_back(ch->raw_id());
          } else {
            for (auto ref : n.child)
              if (ref != 0xffffffffu) in.kids.push_back(ref);
          }
          nodes[n.raw_id()] = in;
        });
        std::set<std::pair<Point<D>, int>> direct;
        for (const auto& [id, n] : nodes) {
          if (n.level != 0 || n.leaf) continue;
          const Box<D> pb = cell_box(n.corner, n.k);
          if (!stabbing(pb)) continue;
          bool chain = false;
          for (auto kid : n.kids) {
            const Info& ch = nodes.at(kid);
            if (ch.leaf) continue;
            const Box<D> cb = cell_box(ch.corner, ch.k);
            if (stabbing(cb) && same_part(pb, cb)) chain = true;
          }
          if (!chain) direct.insert({n.corner, n.k});
        }
        std::set<std::pair<Point<D>, int>> found(crit.begin(), crit.end());
        CHECK(found.size() == crit.size(), "%s: a critical square was listed twice", tag);
        CHECK(found == direct, "%s: critical squares differ: %zu through the levels, %zu directly (eps %.1f)", tag,
              found.size(), direct.size(), eps);
      }
      // A ball of radius 0 holds the centre only if it is stored.
      Point<D> s0 = all[rng() % all.size()];
      CHECK(tree.approx_range_ball(s0, 0.0, eps) >= 1, "%s: ball of radius 0 at a stored point", tag);
    }
    for (int i = 0; i < 200; ++i) {
      Point<D> q = i % 2 ? all[rng() % all.size()] : generate_queries<D>("uniform", pts, 1, rng())[0];
      auto got = tree.approx_nn(q, eps);
      CHECK(got.has_value(), "%s: nn returned nothing", tag);
      double best = std::numeric_limits<double>::infinity();
      for (const auto& p : all) best = std::min(best, dist2(q, p));
      if (got) {
        CHECK(ref.count(*got), "%s: nn returned a point not in the set", tag);
        CHECK(dist2(q, *got) <= best * (1 + eps) * (1 + eps) * (1 + 1e-9), "%s: nn too far (eps %.1f)", tag, eps);
      }
    }
  }

  // Erase a random half, then everything.
  std::shuffle(all.begin(), all.end(), rng);
  for (std::size_t i = 0; i < all.size() / 2; ++i) {
    CHECK(tree.erase(all[i]), "%s: erase of stored point failed", tag);
    ref.erase(all[i]);
    CHECK(!tree.erase(all[i]), "%s: double erase succeeded", tag);
  }
  CHECK(tree.size() == ref.size(), "%s: size after erase", tag);
  CHECK(tree.check_invariants(&err), "%s: after erase: %s", tag, err.c_str());
  for (std::size_t i = 0; i < all.size(); ++i)
    CHECK(tree.contains(all[i]) == (i >= all.size() / 2), "%s: contains after erase", tag);

  // Interleave inserts and erases.
  for (int i = 0; i < 5000; ++i) {
    Point<D> p = all[rng() % all.size()];
    if (rng() & 1)
      CHECK(tree.insert(p) == ref.insert(p).second, "%s: mixed insert", tag);
    else
      CHECK(tree.erase(p) == (ref.erase(p) > 0), "%s: mixed erase", tag);
  }
  CHECK(tree.size() == ref.size(), "%s: size after mixed ops", tag);
  CHECK(tree.check_invariants(&err), "%s: after mixed ops: %s", tag, err.c_str());

  for (const auto& p : std::vector<Point<D>>(ref.begin(), ref.end())) CHECK(tree.erase(p), "%s: final erase", tag);
  if constexpr (requires { tree.dead_count(); }) {
    CHECK(tree.size() == 0 && tree.check_invariants(&err), "%s: all dead: %s", tag, err.c_str());
    CHECK(!tree.approx_nn(Point<D>{}, 0.0).has_value(), "%s: nn on a tree of dead leaves", tag);
    tree.rebuild();  // leaves the empty tree the checks below expect
  }
  CHECK(tree.size() == 0 && tree.levels() == 1 && tree.node_count() == 1, "%s: tree not empty at the end", tag);
  CHECK(tree.check_invariants(&err), "%s: empty tree: %s", tag, err.c_str());
  CHECK(!tree.approx_nn(Point<D>{}, 0.0).has_value(), "%s: nn on empty tree", tag);
}

// bulk_build must give the tree that inserting the points in order and then calling relayout() gives, node for node.
template <int D>
static void bulk_matches_relayout(const std::string& dist, std::size_t n, std::uint64_t seed, bool shortcut = true) {
  using Tree = Compact32SkipQuadtree<D, NullTracer>;
  auto alloc = make_allocator("arena", sizeof(typename Tree::Node), 4 * n, seed);
  NullTracer tracer;
  auto pts = generate_points<D>(dist, n, seed);
  Tree a(*alloc, tracer, seed), b(*alloc, tracer, seed);
  for (const auto& p : pts) a.insert(p);
  a.relayout();
  b.set_shortcut(shortcut);
  b.bulk_build(pts);
  std::string err, tag = std::string("bulk") + (shortcut ? "/" : "/noshortcut/") + dist;
  CHECK(b.check_invariants(&err), "%s: invariants: %s", tag.c_str(), err.c_str());
  CHECK(a.size() == b.size() && a.levels() == b.levels() && a.node_count() == b.node_count(), "%s: shape", tag.c_str());
  auto dump = [](const Tree& t) {
    std::vector<std::vector<std::uint64_t>> v;
    t.for_each_node([&](const auto& x) {
      std::vector<std::uint64_t> row{x.id,
                                     static_cast<std::uint64_t>(x.k),
                                     static_cast<std::uint64_t>(x.level),
                                     static_cast<std::uint64_t>(x.nchild),
                                     x.leaf,
                                     x.down};
      for (auto c : x.corner) row.push_back(c);
      for (auto c : x.child) row.push_back(c);
      v.push_back(std::move(row));
    });
    return v;
  };
  CHECK(dump(a) == dump(b), "%s: bulk tree differs from insert + relayout", tag.c_str());
  for (const auto& p : pts) CHECK(b.contains(p), "%s: stored point not found", tag.c_str());
  // Range, ball and critical-square queries on the bulk tree (which answers a whole cell from its sorted arrays in 2D)
  // report what the insert-built tree (which walks the cell) reports.
  std::mt19937_64 rng(seed);
  for (double eps : {0.0, 0.25}) {
    for (int i = 0; i < 80; ++i) {
      const Point<D> c = i % 2 ? pts[rng() % n] : generate_queries<D>("uniform", pts, 1, rng())[0];
      const Box<D> bx = box_around<D>(c, std::pow(10.0, -static_cast<double>(i % 5)));
      const double rad = 0.5 * static_cast<double>(bx.hi[0] - bx.lo[0] + 1);
      std::vector<Point<D>> ga, gb;
      CHECK(a.approx_range(bx, eps, &ga) == b.approx_range(bx, eps, &gb), "%s: box count differs", tag.c_str());
      std::sort(ga.begin(), ga.end());
      std::sort(gb.begin(), gb.end());
      CHECK(ga == gb, "%s: box result differs (eps %.2f)", tag.c_str(), eps);
      CHECK(a.approx_range(bx, eps) == gb.size(), "%s: box count without listing", tag.c_str());
      CHECK(b.approx_range(bx, eps) == gb.size(), "%s: box count without listing (bulk)", tag.c_str());
      ga.clear();
      gb.clear();
      CHECK(a.approx_range_ball(c, rad, eps, &ga) == b.approx_range_ball(c, rad, eps, &gb), "%s: ball count",
            tag.c_str());
      std::sort(ga.begin(), ga.end());
      std::sort(gb.begin(), gb.end());
      CHECK(ga == gb, "%s: ball result differs (eps %.2f)", tag.c_str(), eps);
      ga.clear();
      gb.clear();
      CHECK(a.approx_range_ball_critical(c, rad, eps, &ga) == b.approx_range_ball_critical(c, rad, eps, &gb),
            "%s: critical-square count", tag.c_str());
      std::sort(ga.begin(), ga.end());
      std::sort(gb.begin(), gb.end());
      CHECK(ga == gb, "%s: critical-square result differs (eps %.2f)", tag.c_str(), eps);
    }
  }
  // The bulk tree is an ordinary tree afterwards: updates keep it valid.
  for (std::size_t i = 0; i < n / 4; ++i) {
    b.erase(pts[i]);
    b.insert(pts[n - 1 - i]);
  }
  CHECK(b.check_invariants(&err), "%s: after updates: %s", tag.c_str(), err.c_str());
  // rebuild() keeps the points.
  const auto before = b.points();
  b.rebuild();
  CHECK(b.check_invariants(&err), "%s: after rebuild: %s", tag.c_str(), err.c_str());
  CHECK(b.size() == before.size(), "%s: size after rebuild", tag.c_str());
  for (const auto& p : before) CHECK(b.contains(p), "%s: point lost by rebuild", tag.c_str());
  // After the updates dropped the arrays and the rebuild made them again, exact boxes still match a brute-force count.
  for (int i = 0; i < 40; ++i) {
    const Box<D> bx = box_around<D>(before[rng() % before.size()], std::pow(10.0, -static_cast<double>(i % 4)));
    std::size_t inside = 0;
    for (const auto& p : before) inside += box_contains(bx, p);
    std::vector<Point<D>> got;
    CHECK(b.approx_range(bx, 0.0, &got) == inside && got.size() == inside, "%s: box after rebuild", tag.c_str());
  }
}

// Updates made after bulk_build are kept beside the sorted arrays (erased indices, inserted points) while they are few.
// Every few updates, exact boxes of several sizes must equal a brute-force count and list, through erasing an array
// point and inserting it again, inserting a new point and erasing it again, and the overflow that drops the arrays.
template <int D>
static void overlay_matches_brute(const std::string& dist, std::size_t n, std::uint64_t seed, bool overlay = true) {
  using Tree = Tower32SkipQuadtree<D, NullTracer>;
  auto alloc = make_allocator("arena", sizeof(typename Tree::Node), 4 * n, seed);
  NullTracer tracer;
  auto all = generate_points<D>(dist, 3 * n, seed);
  std::set<Point<D>> seen;
  std::vector<Point<D>> live, fresh;
  for (const auto& p : all) {
    if (!seen.insert(p).second) continue;
    (live.size() < n ? live : fresh).push_back(p);
  }
  Tree t(*alloc, tracer, seed);
  t.set_overlay(overlay);
  t.bulk_build(live);
  std::mt19937_64 rng(seed + 5);
  std::string tag = std::string(overlay ? "overlay/" : "no overlay/") + dist;
  std::vector<Point<D>> gone;  // erased points that may be inserted again
  std::size_t next = 0;
  auto check = [&]() {
    for (int i = 0; i < 12; ++i) {
      const Box<D> bx = box_around<D>(live[rng() % live.size()], std::pow(10.0, -static_cast<double>(i % 4)));
      std::vector<Point<D>> want, got;
      for (const auto& p : live)
        if (box_contains(bx, p)) want.push_back(p);
      CHECK(t.approx_range(bx, 0.0, &got) == want.size(), "%s: count with updates", tag.c_str());
      CHECK(t.approx_range(bx, 0.0) == want.size(), "%s: count without listing", tag.c_str());
      std::sort(want.begin(), want.end());
      std::sort(got.begin(), got.end());
      CHECK(got == want, "%s: list with updates", tag.c_str());
    }
  };
  check();
  for (int step = 0; step < 400; ++step) {
    const unsigned op = static_cast<unsigned>(rng() % 4);
    if (op == 0 || (op == 3 && gone.empty())) {  // insert a new point
      if (next < fresh.size() && t.insert(fresh[next])) live.push_back(fresh[next++]);
    } else if (op == 1 || live.size() < 10) {  // erase a random point
      const std::size_t v = static_cast<std::size_t>(rng() % live.size());
      CHECK(t.erase(live[v]), "%s: erase", tag.c_str());
      gone.push_back(live[v]);
      live[v] = live.back();
      live.pop_back();
    } else if (op == 2) {  // erase a point that was inserted recently
      const std::size_t v = live.size() - 1 - static_cast<std::size_t>(rng() % std::min<std::size_t>(live.size(), 8));
      CHECK(t.erase(live[v]), "%s: erase recent", tag.c_str());
      gone.push_back(live[v]);
      live[v] = live.back();
      live.pop_back();
    } else {  // insert an erased point again
      const std::size_t v = static_cast<std::size_t>(rng() % gone.size());
      CHECK(t.insert(gone[v]), "%s: reinsert", tag.c_str());
      live.push_back(gone[v]);
      gone[v] = gone.back();
      gone.pop_back();
    }
    if (step % 20 == 0) check();
  }
  std::string err;
  CHECK(t.check_invariants(&err), "%s: invariants after updates: %s", tag.c_str(), err.c_str());
  check();
  // Enough updates to overflow the overlay: the arrays are dropped and the walk answers.
  for (std::size_t i = 0; i < 600 && next < fresh.size(); ++i)
    if (t.insert(fresh[next])) live.push_back(fresh[next++]);
  check();
  t.rebuild();
  check();
}

// Points in a small corner of the domain, a dense core and a few strays far away: the rule that decides which cells the
// sorted arrays answer counts the occupied cells of each level, so these sets reach every part of it. Exact boxes from
// a hair's breadth to the whole domain must equal a brute-force count and list, with the shortcut on and off, and for
// the degenerate sizes (one point, a few points, all in one cell).
static void corner_set_matches_brute(std::size_t n, std::uint64_t seed) {
  using Tree = Tower32SkipQuadtree<2, NullTracer>;
  std::mt19937_64 rng(seed);
  std::set<Point<2>> seen;
  std::vector<Point<2>> pts;
  while (pts.size() < n) {
    Point<2> p;
    if (pts.size() % 50 == 49) {  // a stray anywhere
      p = Point<2>{static_cast<Coord>(rng() >> 32), static_cast<Coord>(rng() >> 32)};
    } else {  // the core: a 4096 x 4096 square far from the origin and the centre
      p = Point<2>{static_cast<Coord>(0x4b000000u + rng() % 4096), static_cast<Coord>(0xa0000000u + rng() % 4096)};
    }
    if (seen.insert(p).second) pts.push_back(p);
  }
  for (const bool shortcut : {true, false}) {
    auto alloc = make_allocator("arena", sizeof(Tree::Node), 4 * n + 16, seed);
    NullTracer tracer;
    Tree t(*alloc, tracer, seed);
    t.set_shortcut(shortcut);
    t.bulk_build(pts);
    const std::string tag =
        std::string("corner set/") + (shortcut ? "shortcut" : "no shortcut") + "/n=" + std::to_string(n);
    for (int i = 0; i < 40; ++i) {
      const Box<2> bx = box_around<2>(pts[rng() % pts.size()], std::pow(10.0, -static_cast<double>(i % 10)));
      std::vector<Point<2>> want, got;
      for (const auto& p : pts)
        if (box_contains(bx, p)) want.push_back(p);
      CHECK(t.approx_range(bx, 0.0, &got) == want.size(), "%s: count", tag.c_str());
      CHECK(t.approx_range(bx, 0.0) == want.size(), "%s: count without listing", tag.c_str());
      std::sort(want.begin(), want.end());
      std::sort(got.begin(), got.end());
      CHECK(got == want, "%s: list", tag.c_str());
    }
    Box<2> all{};
    for (int d = 0; d < 2; ++d) {
      all.lo[d] = 0;
      all.hi[d] = kCoordMax;
    }
    CHECK(t.approx_range(all, 0.0) == pts.size(), "%s: whole domain", tag.c_str());
  }
}

// The whole-cell shortcut can be switched off; the answers must not change. Two trees on the same points, one with the
// shortcut and one without, and the same tree switched off after the build and on again by rebuild(), all agree with a
// brute-force count and list, for boxes of every size up to the whole domain (so whole cells are certainly reported).
template <int D>
static void shortcut_switch_matches_brute(const std::string& dist, std::size_t n, std::uint64_t seed) {
  using Tree = Tower32SkipQuadtree<D, NullTracer>;
  auto alloc = make_allocator("arena", sizeof(typename Tree::Node), 8 * n, seed);
  NullTracer tracer;
  auto pts = generate_points<D>(dist, n, seed);
  pts.erase(std::unique(pts.begin(), pts.end()), pts.end());
  std::set<Point<D>> uniq(pts.begin(), pts.end());
  pts.assign(uniq.begin(), uniq.end());
  Tree on(*alloc, tracer, seed), off(*alloc, tracer, seed), toggled(*alloc, tracer, seed);
  CHECK(on.shortcut() && !(off.set_shortcut(false), off.shortcut()), "shortcut flag");
  on.bulk_build(pts);
  off.bulk_build(pts);
  toggled.bulk_build(pts);
  toggled.set_shortcut(false);  // drops the arrays of a built tree
  std::string err, tag = "switch/" + dist;
  for (Tree* t : {&on, &off, &toggled})
    CHECK(t->check_invariants(&err), "%s: invariants: %s", tag.c_str(), err.c_str());
  std::mt19937_64 rng(seed + 77);
  auto check = [&](const char* what) {
    for (int i = 0; i < 40; ++i) {
      const Box<D> bx = i == 39 ? box_around<D>(pts[0], 1.0)
                                : box_around<D>(pts[rng() % pts.size()], std::pow(10.0, -static_cast<double>(i % 5)));
      std::vector<Point<D>> want;
      for (const auto& p : pts)
        if (box_contains(bx, p)) want.push_back(p);
      std::sort(want.begin(), want.end());
      for (Tree* t : {&on, &off, &toggled}) {
        std::vector<Point<D>> got;
        CHECK(t->approx_range(bx, 0.0, &got) == want.size(), "%s %s: count with listing", tag.c_str(), what);
        CHECK(t->approx_range(bx, 0.0) == want.size(), "%s %s: count", tag.c_str(), what);
        std::sort(got.begin(), got.end());
        CHECK(got == want, "%s %s: list", tag.c_str(), what);
      }
    }
  };
  check("built");
  toggled.set_shortcut(true);  // takes effect at the next rebuild
  toggled.rebuild();
  CHECK(toggled.check_invariants(&err), "%s: invariants after rebuild: %s", tag.c_str(), err.c_str());
  check("rebuilt");
  // The switch off survives updates and rebuild().
  off.rebuild();
  CHECK(!off.shortcut() && off.check_invariants(&err), "%s: off after rebuild: %s", tag.c_str(), err.c_str());
  check("off rebuilt");
}

// The map-application workloads (viewport windows, heat-map cells, moved points) against a brute-force count.
template <int D>
static void map_workloads_match_brute(const std::string& dist, std::size_t n, std::uint64_t seed) {
  using Tree = Tower32SkipQuadtree<D, NullTracer>;
  auto alloc = make_allocator("arena", sizeof(typename Tree::Node), 4 * n, seed);
  NullTracer tracer;
  std::set<Point<D>> seen;
  std::vector<Point<D>> pts;
  for (const auto& p : generate_points<D>(dist, 2 * n, seed))
    if (pts.size() < n && seen.insert(p).second) pts.push_back(p);
  Tree t(*alloc, tracer, seed);
  t.bulk_build(pts);
  std::mt19937_64 rng(seed + 77);
  const std::string tag = "map/" + dist;
  for (int i = 0; i < 20; ++i) {
    const double w = std::pow(10.0, -1.0 - (i % 3));
    const Box<D> win = window_around<D>(pts[rng() % pts.size()], w, w * 9 / 16);
    // Heat-map cells tile the window: disjoint, their counts add up to the window's, and each is exact.
    const auto cells = heatmap_cells<D>(win, 4);
    std::size_t sum = 0, in_window = 0;
    for (const auto& p : pts) in_window += box_contains(win, p);
    for (const auto& c : cells) {
      std::size_t want = 0;
      for (const auto& p : pts) want += box_contains(c, p);
      CHECK(t.approx_range(c, 0.0) == want, "%s: heat-map cell count", tag.c_str());
      sum += want;
    }
    CHECK(sum == in_window, "%s: cells add up to the window (%zu vs %zu)", tag.c_str(), sum, in_window);
    CHECK(t.approx_range(win, 0.0) == in_window, "%s: window count", tag.c_str());
  }
  // Moving a point: erase it, insert the moved copy, and the stored set follows.
  std::set<Point<D>> live(pts.begin(), pts.end());
  for (int i = 0; i < 300; ++i) {
    const Point<D> old = pts[static_cast<std::size_t>(rng() % pts.size())];
    if (!live.count(old)) continue;
    Point<D> q = moved_point<D>(old, 1 << 20, rng);
    if (live.count(q)) continue;
    CHECK(t.erase(old) && t.insert(q), "%s: move", tag.c_str());
    live.erase(old);
    live.insert(q);
    for (int d = 0; d < D; ++d)
      CHECK(std::abs(static_cast<std::int64_t>(q[d]) - static_cast<std::int64_t>(old[d])) <= (1 << 20), "%s: radius",
            tag.c_str());
  }
  CHECK(t.size() == live.size(), "%s: size after moves", tag.c_str());
  const Box<D> all = window_around<D>(pts[0], 2.0, 2.0);  // clipped to the whole domain
  CHECK(t.approx_range(all, 0.0) == live.size(), "%s: whole-domain count after moves", tag.c_str());
}

// The tombstone tree: erase marks a leaf dead, every read path skips dead leaves, insert of an erased point revives it,
// and the tree is rebuilt when the dead leaves pass the threshold. Compared with a brute-force set after every few
// updates on every query type, through re-inserts, erases of recent inserts and the threshold being crossed (or never).
template <int D>
static void tombstone_matches_brute(const std::string& dist, std::size_t n, std::uint64_t seed, double frac,
                                    bool overlay = true, bool bulk = true) {
  using Tree = Tombstone32SkipQuadtree<D, NullTracer>;
  auto alloc = make_allocator("arena", sizeof(typename Tree::Node), 4 * n, seed);
  NullTracer tracer;
  auto all = generate_points<D>(dist, 3 * n, seed);
  std::set<Point<D>> seen;
  std::vector<Point<D>> live, fresh;
  for (const auto& p : all) {
    if (!seen.insert(p).second) continue;
    (live.size() < n ? live : fresh).push_back(p);
  }
  Tree t(*alloc, tracer, seed);
  t.set_overlay(overlay);
  t.set_rebuild_threshold(frac, 8);
  if (bulk) {
    t.bulk_build(live);
  } else {
    for (const auto& p : live) t.insert(p);
    t.relayout();
  }
  std::mt19937_64 rng(seed + 5);
  char name[96];
  std::snprintf(name, sizeof(name), "tombstone%dD/%s/frac %g%s%s", D, dist.c_str(), frac, overlay ? "" : "/no overlay",
                bulk ? "" : "/inserted");
  const std::string tag = name;
  std::vector<Point<D>> gone;
  std::size_t next = 0;
  std::string err;
  auto check = [&](const char* what) {
    CHECK(t.size() == live.size(), "%s %s: size %zu vs %zu", tag.c_str(), what, t.size(), live.size());
    CHECK(t.check_invariants(&err), "%s %s: invariants: %s", tag.c_str(), what, err.c_str());
    for (int i = 0; i < 8; ++i) {
      const Box<D> bx = i == 7 ? box_around<D>(live[0], 1.0)
                               : box_around<D>(live[rng() % live.size()], std::pow(10.0, -static_cast<double>(i % 4)));
      std::vector<Point<D>> want, got;
      for (const auto& p : live)
        if (box_contains(bx, p)) want.push_back(p);
      CHECK(t.approx_range(bx, 0.0, &got) == want.size(), "%s %s: range count with listing", tag.c_str(), what);
      CHECK(t.approx_range(bx, 0.0) == want.size(), "%s %s: range count", tag.c_str(), what);
      std::sort(want.begin(), want.end());
      std::sort(got.begin(), got.end());
      CHECK(got == want, "%s %s: range list", tag.c_str(), what);
    }
    const std::set<Point<D>> lv(live.begin(), live.end());
    for (int i = 0; i < 6; ++i) {
      const Point<D> c = live[rng() % live.size()];
      const Box<D> bb = box_around<D>(c, std::pow(10.0, -static_cast<double>(i % 4)));
      const double rad = 0.5 * static_cast<double>(bb.hi[0] - bb.lo[0] + 1);
      std::size_t want = 0;
      for (const auto& p : live) want += dist2(c, p) <= rad * rad;
      std::vector<Point<D>> got;
      CHECK(t.approx_range_ball(c, rad, 0.0, &got) == want && got.size() == want, "%s %s: ball", tag.c_str(), what);
      CHECK(t.approx_range_ball(c, rad, 0.0) == want, "%s %s: ball count", tag.c_str(), what);
      got.clear();
      CHECK(t.approx_range_ball_critical(c, rad, 0.0, &got) == want && got.size() == want, "%s %s: critical",
            tag.c_str(), what);
      got.clear();  // with eps the answer may include points up to the grown radius, but never a dead one
      t.approx_range_ball(c, rad, 0.3, &got);
      for (const auto& p : got) CHECK(lv.count(p), "%s %s: ball reported a dead point", tag.c_str(), what);
      got.clear();
      t.approx_range_ball_critical(c, rad, 0.3, &got);
      for (const auto& p : got) CHECK(lv.count(p), "%s %s: critical reported a dead point", tag.c_str(), what);
    }
    for (int i = 0; i < 20; ++i) {
      const Point<D> q = i % 2 ? live[rng() % live.size()] : generate_queries<D>("uniform", live, 1, rng())[0];
      const auto got = t.approx_nn(q, 0.0);
      CHECK(got.has_value(), "%s %s: nn nothing", tag.c_str(), what);
      double best = std::numeric_limits<double>::infinity();
      for (const auto& p : live) best = std::min(best, dist2(q, p));
      if (got) CHECK(dist2(q, *got) == best, "%s %s: nn %.3g vs %.3g", tag.c_str(), what, dist2(q, *got), best);
    }
    for (int i = 0; i < 20; ++i)
      CHECK(t.contains(live[rng() % live.size()]), "%s %s: live not found", tag.c_str(), what);
    for (int i = 0; i < 20 && !gone.empty(); ++i)
      CHECK(!t.contains(gone[rng() % gone.size()]), "%s %s: dead point found", tag.c_str(), what);
  };
  check("built");
  for (int step = 0; step < 600; ++step) {
    const unsigned op = static_cast<unsigned>(rng() % 5);
    if (op == 0 && next < fresh.size()) {  // insert a new point
      CHECK(t.insert(fresh[next]), "%s: insert new", tag.c_str());
      live.push_back(fresh[next++]);
    } else if ((op == 1 || op == 4 || live.size() < 10) && live.size() > 2) {  // erase a random point
      const std::size_t v = static_cast<std::size_t>(rng() % live.size());
      CHECK(t.erase(live[v]), "%s: erase", tag.c_str());
      CHECK(!t.erase(live[v]), "%s: erase twice", tag.c_str());
      gone.push_back(live[v]);
      live[v] = live.back();
      live.pop_back();
    } else if (op == 2 && live.size() > 2) {  // erase the newest point, which may sit beside dead leaves
      CHECK(t.erase(live.back()), "%s: erase recent", tag.c_str());
      gone.push_back(live.back());
      live.pop_back();
    } else if (!gone.empty()) {  // insert an erased point again (a dead leaf is revived, or a rebuilt tree inserts it)
      const std::size_t v = static_cast<std::size_t>(rng() % gone.size());
      CHECK(t.insert(gone[v]), "%s: reinsert", tag.c_str());
      CHECK(!t.insert(gone[v]), "%s: insert of a live point", tag.c_str());
      live.push_back(gone[v]);
      gone[v] = gone.back();
      gone.pop_back();
    }
    if (step % 25 == 0) check("updating");
  }
  check("end");
  if (frac < 0) {
    CHECK(t.auto_rebuilds() == 0 && t.dead_count() > 0, "%s: never means never (%zu dead)", tag.c_str(),
          t.dead_count());
  } else if (frac < 0.3) {
    CHECK(t.auto_rebuilds() > 0, "%s: the threshold was never crossed", tag.c_str());
    CHECK(static_cast<double>(t.dead_count()) <= frac * static_cast<double>(t.dead_count() + t.size()) + 8,
          "%s: dead leaves above the threshold", tag.c_str());
  }
  // relayout keeps dead leaves and their marks; rebuild drops them.
  const std::size_t dead = t.dead_count(), nodes = t.node_count();
  t.relayout();
  CHECK(t.dead_count() == dead && t.node_count() == nodes && t.size() == live.size(), "%s: relayout changed counts",
        tag.c_str());
  check("relaid out");
  t.rebuild();
  CHECK(t.dead_count() == 0 && t.size() == live.size(), "%s: rebuild left dead leaves", tag.c_str());
  check("rebuilt");
  // Erase everything, then bring a few back.
  const auto copy = live;
  for (const auto& p : copy) CHECK(t.erase(p), "%s: erase all", tag.c_str());
  CHECK(t.size() == 0 && !t.contains(copy[0]) && t.approx_range(box_around<D>(copy[0], 1.0), 0.0) == 0 &&
            !t.approx_nn(copy[0], 0.0).has_value(),
        "%s: empty live set", tag.c_str());
  CHECK(t.check_invariants(&err), "%s: all erased: %s", tag.c_str(), err.c_str());
  const auto keep = static_cast<std::ptrdiff_t>(std::min<std::size_t>(3, copy.size()));
  live.assign(copy.begin(), copy.begin() + keep);
  gone.assign(copy.begin() + keep, copy.end());
  for (const auto& p : live) CHECK(t.insert(p), "%s: bring back", tag.c_str());
  check("brought back");
}

// load_points_csv: rescales to the bounding box, unless the file says its numbers are grid coordinates already.
static void csv_loader() {
  const char* path = "sqt_test_points.csv";
  {
    std::ofstream f(path);
    f << "# sqt-grid 4294967296\n10,20\n4294967295,0\nnot a point\n";
  }
  auto raw = load_points_csv<2>(path);
  CHECK(raw.size() == 2 && raw[0][0] == 10 && raw[0][1] == 20 && raw[1][0] == 4294967295u && raw[1][1] == 0,
        "csv on the grid is not rescaled");
  {
    std::ofstream f(path);
    f << "10 20\n30,40\n";
  }
  auto scaled = load_points_csv<2>(path);
  CHECK(scaled.size() == 2 && scaled[0][0] == 0 && scaled[1][0] == static_cast<Coord>(kCoordMax),
        "csv without the line is rescaled");
  std::remove(path);
}

int main() {
  static_assert(sizeof(SkipQuadtree<2>::Node) == 64, "2D node should be one cache line");
  static_assert(sizeof(CompactSkipQuadtree<2>::Node) == 64, "2D internal node should be one cache line");
  static_assert(sizeof(CompactSkipQuadtree<2>::Leaf) == 16, "2D leaf should be a quarter of a cache line");
  static_assert(sizeof(Compact32SkipQuadtree<2>::Node) == 32, "2D internal node should be half a cache line");
  static_assert(sizeof(Compact32SkipQuadtree<2>::Leaf) == 8, "2D leaf should be a point");
  // A new tree class gets the same loop with its own template in place of SkipQuadtree.
  for (const auto& dist : distribution_names()) {
    for (const char* alloc : {"malloc", "arena", "scatter"})
      run<SkipQuadtree, 2, NullTracer>("baseline", dist, alloc, 3000, 42);
    run<SkipQuadtree, 2, RecordingTracer>("baseline", dist, "arena", 1500, 7);
    run<SkipQuadtree, 3, NullTracer>("baseline", dist, "malloc", 2000, 11);
    for (std::uint64_t seed = 1; seed <= 5; ++seed)
      run<SkipQuadtree, 2, NullTracer>("baseline", dist, "malloc", 200, seed);
    // The compact tree makes its own pools, so the allocator name does nothing.
    run<CompactSkipQuadtree, 2, NullTracer>("compact", dist, "arena", 3000, 42);
    run<CompactSkipQuadtree, 2, RecordingTracer>("compact", dist, "arena", 1500, 7);
    run<CompactSkipQuadtree, 3, NullTracer>("compact", dist, "arena", 2000, 11);
    for (std::uint64_t seed = 1; seed <= 5; ++seed)
      run<CompactSkipQuadtree, 2, NullTracer>("compact", dist, "arena", 200, seed);
    run<Compact32SkipQuadtree, 2, NullTracer>("compact32", dist, "arena", 3000, 42);
    run<Compact32SkipQuadtree, 2, RecordingTracer>("compact32", dist, "arena", 1500, 7);
    run<Compact32SkipQuadtree, 3, NullTracer>("compact32", dist, "arena", 2000, 11);
    for (std::uint64_t seed = 1; seed <= 5; ++seed)
      run<Compact32SkipQuadtree, 2, NullTracer>("compact32", dist, "arena", 200, seed);
    for (double frac : {0.5, 0.05, -1.0}) {
      run<Tombstone32SkipQuadtree, 2, NullTracer>("tombstone32", dist, "arena", 3000, 42, frac);
      run<Tombstone32SkipQuadtree, 2, RecordingTracer>("tombstone32", dist, "arena", 1500, 7, frac);
      run<Tombstone32SkipQuadtree, 3, NullTracer>("tombstone32", dist, "arena", 2000, 11, frac);
    }
    for (std::uint64_t seed = 1; seed <= 5; ++seed)
      run<Tombstone32SkipQuadtree, 2, NullTracer>("tombstone32", dist, "arena", 200, seed);
    run<Tower32SkipQuadtree, 2, NullTracer>("tower32", dist, "arena", 3000, 42);
    run<Tower32SkipQuadtree, 2, RecordingTracer>("tower32", dist, "arena", 1500, 7);
    run<Tower32SkipQuadtree, 3, NullTracer>("tower32", dist, "arena", 2000, 11);
    for (std::uint64_t seed = 1; seed <= 5; ++seed)
      run<Tower32SkipQuadtree, 2, NullTracer>("tower32", dist, "arena", 200, seed);
  }
  for (const std::size_t n : {1, 2, 7, 8, 9, 300, 4000}) corner_set_matches_brute(n, 17 + n);
  for (const auto& dist : distribution_names()) {
    bulk_matches_relayout<2>(dist, 3000, 42);
    bulk_matches_relayout<2>(dist, 3000, 42, false);
    bulk_matches_relayout<3>(dist, 1500, 11, false);
    overlay_matches_brute<2>(dist, 3000, 42);
    overlay_matches_brute<2>(dist, 3000, 42, false);
    overlay_matches_brute<3>(dist, 1500, 9, false);
    shortcut_switch_matches_brute<2>(dist, 3000, 42);
    shortcut_switch_matches_brute<3>(dist, 1500, 5);
    overlay_matches_brute<3>(dist, 1500, 9);
    overlay_matches_brute<2>(dist, 3000, 42, false);  // the switch: same answers without the sorted arrays
    bulk_matches_relayout<3>(dist, 2000, 11);
    for (std::uint64_t seed = 1; seed <= 5; ++seed) bulk_matches_relayout<2>(dist, 200, seed);
    bulk_matches_relayout<2>(dist, 1, 3);
    bulk_matches_relayout<2>(dist, 2, 3);
  }
  for (const auto& dist : distribution_names()) {
    for (double frac : {-1.0, 0.5, 0.1}) {
      tombstone_matches_brute<2>(dist, 2000, 42, frac);
      tombstone_matches_brute<3>(dist, 800, 9, frac);
    }
    tombstone_matches_brute<2>(dist, 2000, 7, 0.08, false);
    tombstone_matches_brute<2>(dist, 1000, 3, 0.08, true, false);
    tombstone_matches_brute<2>(dist, 60, 5, 0.2);
  }
  for (const auto& dist : distribution_names()) {
    map_workloads_match_brute<2>(dist, 3000, 42);
    map_workloads_match_brute<3>(dist, 1500, 9);
  }
  csv_loader();
  if (failures) {
    std::printf("%d failure(s)\n", failures);
    return 1;
  }
  std::printf("all tests passed\n");
  return 0;
}
