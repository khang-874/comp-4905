// Orders, packing and trace rewriting of the what-if layouts, on small trees with known answers.

#include <cstdio>
#include <vector>

#include "layout.hpp"

using namespace sqt;

static int failures = 0;
#define CHECK(cond)                                               \
  do {                                                            \
    if (!(cond)) {                                                \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      ++failures;                                                 \
    }                                                             \
  } while (0)

using V = std::vector<std::uint32_t>;

static void add(NodeTable& t, std::uint8_t level, bool leaf, std::uint64_t addr, std::uint32_t down = kNone) {
  LayoutNode n;
  n.id = 100 + static_cast<std::uint32_t>(t.nodes.size());
  n.level = level;
  n.leaf = leaf;
  n.addr = addr;
  n.down = down;
  t.by_id[n.id] = static_cast<std::uint32_t>(t.nodes.size());
  t.nodes.push_back(n);
}

static void link(NodeTable& t, std::uint32_t parent, std::uint32_t child) {
  t.nodes[parent].children.push_back(child);
  t.nodes[child].parent = parent;
}

int main() {
  {  // A perfect binary tree of 15 nodes; node i has children 2i + 1 and 2i + 2.
    NodeTable t;
    for (std::uint32_t i = 0; i < 15; ++i) add(t, 0, i >= 7, 64 * (14 - i));  // addresses run backwards
    for (std::uint32_t i = 0; i < 7; ++i) {
      link(t, i, 2 * i + 1);
      link(t, i, 2 * i + 2);
    }
    t.roots = {0};
    CHECK(make_order(t, Order::Bfs) == (V{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14}));
    CHECK(make_order(t, Order::Dfs) == (V{0, 1, 3, 7, 8, 4, 9, 10, 2, 5, 11, 12, 6, 13, 14}));
    // van Emde Boas: the top two levels, then each two-level subtree below them.
    CHECK(make_order(t, Order::Veb) == (V{0, 1, 2, 3, 7, 8, 4, 9, 10, 5, 11, 12, 6, 13, 14}));
    // Built order is by current address, here the reverse of the numbering.
    CHECK(make_order(t, Order::Built) == (V{14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0}));
    // Every order lists each node exactly once.
    for (Order o : {Order::Built, Order::Bfs, Order::Dfs, Order::Veb, Order::TowerDfs, Order::TowerVeb}) {
      V order = make_order(t, o);
      std::vector<int> seen(15, 0);
      for (auto i : order) ++seen[i];
      bool once = order.size() == 15;
      for (int s : seen) once = once && s == 1;
      CHECK(once);
    }
  }
  {  // Two skip levels. Level 0: root 0 with leaves 1 and 2. Level 1: root 3 (copy of 0) with child 4 (copy of 1).
    NodeTable t;
    add(t, 0, false, 0);
    add(t, 0, true, 64);
    add(t, 0, true, 128);
    add(t, 1, false, 192, 0);
    add(t, 1, true, 256, 1);
    link(t, 0, 1);
    link(t, 0, 2);
    link(t, 3, 4);
    t.roots = {0, 3};
    CHECK(make_order(t, Order::Dfs) == (V{0, 1, 2, 3, 4}));
    // Towers: each level-0 node is followed by its copies on the levels above.
    CHECK(make_order(t, Order::TowerDfs) == (V{0, 3, 1, 4, 2}));
    CHECK(make_order(t, Order::TowerVeb) == (V{0, 3, 1, 4, 2}));

    // Packing: leaves 16 bytes, other nodes 32, in tower order.
    V order = make_order(t, Order::TowerDfs);
    auto addr = pack(t, order, 16, 32);
    CHECK((addr == std::vector<std::uint64_t>{0, 64, 96, 32, 80}));
    CHECK(packed_bytes(t, order, 16, 32) == 112);

    // Alignment: a 64-byte node starts on a block boundary even after a 16-byte leaf.
    auto aligned = pack(t, order, 16, 64);
    for (std::size_t i = 0; i < t.nodes.size(); ++i) CHECK(aligned[i] % (t.nodes[i].leaf ? 16 : 64) == 0);

    // Rewriting: an access keeps its offset, moved back if it would run past the smaller node.
    std::vector<Event> ev{
        Event{16, 100, 0, 8, 0, 0},       // node 0, offset 16, still inside 32 bytes
        Event{64 + 24, 101, 0, 8, 0, 0},  // leaf 1, offset 24; the leaf is now 16 bytes, so offset 8
        Event{999, 555, 0, 8, 0, 0},      // not in the table: unchanged
    };
    auto out = remap(ev, t, addr, 16, 32);
    CHECK(out[0].addr == 0 + 16);
    CHECK(out[1].addr == 64 + 8 && out[1].size == 8);
    CHECK(out[2].addr == 999);
  }
  {  // Names.
    Order o{};
    CHECK(parse_order("veb", &o) && o == Order::Veb);
    CHECK(parse_order("tower-dfs", &o) && o == Order::TowerDfs);
    CHECK(!parse_order("nope", &o));
  }
  if (failures) return 1;
  std::printf("all tests passed\n");
  return 0;
}
