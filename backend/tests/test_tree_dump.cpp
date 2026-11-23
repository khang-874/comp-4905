// The node dump behind GET /api/tree, for the baseline, compact32 and tower32 trees.

#include <cstdio>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "sqt/allocator.hpp"
#include "sqt/compact32_quadtree.hpp"
#include "sqt/skip_quadtree.hpp"
#include "sqt/workload.hpp"
#include "tree_dump.hpp"

using namespace sqt;
using nlohmann::json;

static int failures = 0;
#define CHECK(cond)                                               \
  do {                                                            \
    if (!(cond)) {                                                \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      ++failures;                                                 \
    }                                                             \
  } while (0)

constexpr int D = 2;

// Properties every dump has: one row per node, unique ids, links that point at rows, sizes that fit the node kind.
template <class Tree>
static json check_dump(const Tree& tree, std::size_t leaf_size, std::size_t node_size) {
  json d = tree_dump(tree);
  std::size_t n = d["id"].size();
  CHECK(n == tree.node_count());
  for (const char* col : {"level", "k", "x", "y", "addr", "size", "parent", "down"}) CHECK(d[col].size() == n);
  std::set<std::uint64_t> ids;
  for (const auto& i : d["id"]) ids.insert(i.get<std::uint64_t>());
  CHECK(ids.size() == n);
  CHECK(d["levels"].get<int>() == tree.levels());
  for (std::size_t i = 0; i < n; ++i) {
    bool leaf = d["k"][i].get<int>() == 0;
    CHECK(d["size"][i].get<std::size_t>() == (leaf ? leaf_size : node_size));
    std::int64_t par = d["parent"][i], dn = d["down"][i];
    CHECK(par == -1 || ids.count(static_cast<std::uint64_t>(par)) == 1);
    CHECK(dn == -1 || ids.count(static_cast<std::uint64_t>(dn)) == 1);
    CHECK(d["level"][i].get<int>() < tree.levels());
  }
  // Exactly the roots have no parent: one per skip level.
  int roots = 0;
  for (const auto& p : d["parent"]) roots += p.get<std::int64_t>() == -1;
  CHECK(roots == tree.levels());
  return d;
}

template <template <int, class> class TreeT>
static std::pair<std::unique_ptr<NodeAllocator>, std::unique_ptr<TreeT<D, NullTracer>>> make(
    const std::string& alloc_kind, std::size_t n, NullTracer& tracer, bool relayout) {
  using Tree = TreeT<D, NullTracer>;
  auto alloc = make_allocator(alloc_kind, sizeof(typename Tree::Node), 4 * n + 4096, 1);
  auto tree = std::make_unique<Tree>(*alloc, tracer, 1);
  for (const auto& p : generate_points<D>("uniform", n, 1)) tree->insert(p);
  if (relayout) {
    if constexpr (requires { tree->relayout(); }) tree->relayout();
  }
  return {std::move(alloc), std::move(tree)};
}

int main() {
  NullTracer tracer;
  {
    auto [alloc, tree] = make<SkipQuadtree>("arena", 2000, tracer, false);
    json d = check_dump(*tree, sizeof(SkipQuadtree<D, NullTracer>::Node), sizeof(SkipQuadtree<D, NullTracer>::Node));
    // Baseline: 64-byte nodes in separate slots.
    std::set<std::uint64_t> slots;
    for (const auto& a : d["addr"]) slots.insert(a.get<std::uint64_t>() / 64);
    CHECK(slots.size() == d["id"].size());
  }
  {
    using C = Compact32SkipQuadtree<D, NullTracer>;
    auto [alloc, tree] = make<Compact32SkipQuadtree>("arena", 2000, tracer, false);
    check_dump(*tree, C::kLeafBytes, sizeof(C::Node));
  }
  {
    using T = Tower32SkipQuadtree<D, NullTracer>;
    auto [alloc, tree] = make<Tower32SkipQuadtree>("arena", 3000, tracer, true);
    json d = check_dump(*tree, T::kLeafBytes, sizeof(T::Node));
    CHECK(d["node_bytes"].get<int>() == 32 && d["leaf_bytes"].get<int>() == 8);
    CHECK(tree->levels() > 1);
    // Tower order: an internal node sits directly after its copy one skip level down, and a leaf directly after the
    // leaf of the same point one level down.
    std::map<std::uint64_t, std::size_t> row;  // id -> row
    for (std::size_t i = 0; i < d["id"].size(); ++i) row[d["id"][i].get<std::uint64_t>()] = i;
    std::size_t checked = 0, leaf_checked = 0;
    std::map<std::pair<double, double>, std::map<int, std::uint64_t>> leaves;  // point -> level -> addr
    for (std::size_t i = 0; i < d["id"].size(); ++i) {
      std::int64_t dn = d["down"][i];
      if (dn >= 0) {
        std::size_t j = row.at(static_cast<std::uint64_t>(dn));
        CHECK(d["addr"][i].get<std::uint64_t>() == d["addr"][j].get<std::uint64_t>() + 32);
        CHECK(d["level"][i].get<int>() == d["level"][j].get<int>() + 1);
        ++checked;
      }
      if (d["k"][i].get<int>() == 0)
        leaves[{d["x"][i].get<double>(), d["y"][i].get<double>()}][d["level"][i].get<int>()] =
            d["addr"][i].get<std::uint64_t>();
    }
    for (const auto& [pt, by_level] : leaves)
      for (const auto& [lvl, a] : by_level)
        if (lvl > 0) {
          CHECK(by_level.at(lvl - 1) + 8 == a);
          ++leaf_checked;
        }
    CHECK(checked > 0 && leaf_checked > 0);
  }
  {
    // A 3D tree has a z column, in [0, 1) and as long as the others; a 2D dump has none.
    auto alloc = make_allocator("arena", sizeof(Tower32SkipQuadtree<3, NullTracer>::Node), 20000, 1);
    Tower32SkipQuadtree<3, NullTracer> tree(*alloc, tracer, 1);
    for (const auto& p : generate_points<3>("uniform", 500, 1)) tree.insert(p);
    tree.relayout();
    json d = tree_dump(tree);
    CHECK(d.contains("z") && d["z"].size() == d["id"].size() && d["id"].size() == tree.node_count());
    for (const auto& v : d["z"]) CHECK(v.get<double>() >= 0 && v.get<double>() < 1);
    CHECK(d["node_bytes"].get<int>() == 64);
    auto [a2, t2] = make<SkipQuadtree>("arena", 100, tracer, false);
    CHECK(!tree_dump(*t2).contains("z"));
  }
  if (failures == 0) std::printf("tree dump tests passed\n");
  return failures == 0 ? 0 : 1;
}
