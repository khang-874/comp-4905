#pragma once
// What-if layouts. The nodes of a built tree are given new addresses, in a chosen order and with chosen node
// sizes, and the recorded trace is rewritten to match, so the cache simulator can say how many misses that layout
// would have before any tree is built that way. The tree itself is not changed.
//
// Why this is worth doing: with 64-byte nodes aligned to 64-byte blocks, every node is its own block, so no order can
// change the number of 64-byte-block misses. Order matters once several nodes share a block: with larger blocks
// (B > 64) or with smaller nodes.
//
// This header knows nothing about the tree class; experiment.cpp fills a NodeTable from the tree.

#include <algorithm>
#include <bit>
#include <cstdint>
#include <string>
#include <unordered_map>
#include <vector>

#include "sqt/tracer.hpp"

namespace sqt {

constexpr std::uint32_t kNone = 0xffffffffu;

struct LayoutNode {
  std::uint32_t id = 0;  // node id, as in the trace
  std::uint8_t level = 0;
  bool leaf = false;
  std::uint32_t parent = kNone;         // indices into NodeTable::nodes
  std::uint32_t down = kNone;           // the same cell one level lower
  std::vector<std::uint32_t> children;  // in slot order
  std::uint64_t addr = 0;               // where the node is now
};

struct NodeTable {
  std::vector<LayoutNode> nodes;
  std::vector<std::uint32_t> roots;                        // roots[level]
  std::unordered_map<std::uint32_t, std::uint32_t> by_id;  // trace node id -> index
};

enum class Order { Built, Bfs, Dfs, Veb, TowerDfs, TowerVeb };

inline const std::vector<std::string>& order_names() {
  static const std::vector<std::string> names{"built", "bfs", "dfs", "veb", "tower-dfs", "tower-veb"};
  return names;
}

inline bool parse_order(const std::string& name, Order* out) {
  const auto& names = order_names();
  auto it = std::find(names.begin(), names.end(), name);
  if (it == names.end()) return false;
  *out = static_cast<Order>(it - names.begin());
  return true;
}

namespace layout_detail {

using Indices = std::vector<std::uint32_t>;

inline void bfs(const NodeTable& t, std::uint32_t root, Indices* out) {
  std::size_t head = out->size();
  out->push_back(root);
  for (; head < out->size(); ++head)
    for (std::uint32_t c : t.nodes[(*out)[head]].children) out->push_back(c);
}

// Preorder, children in slot order.
inline void dfs(const NodeTable& t, std::uint32_t root, Indices* out) {
  Indices stack{root};
  while (!stack.empty()) {
    std::uint32_t n = stack.back();
    stack.pop_back();
    out->push_back(n);
    const auto& ch = t.nodes[n].children;
    for (auto it = ch.rbegin(); it != ch.rend(); ++it) stack.push_back(*it);
  }
}

inline int height(const NodeTable& t, std::uint32_t n) {
  int h = 0;
  for (std::uint32_t c : t.nodes[n].children) h = std::max(h, height(t, c));
  return h + 1;
}

// van Emde Boas order of the part of the subtree at `root` that is at most h levels deep: cut it into a top part of
// ceil(h / 2) levels and the subtrees hanging below it, and lay out the top, then each subtree, the same way.
inline void veb(const NodeTable& t, std::uint32_t root, int h, Indices* out) {
  if (h <= 1) {
    out->push_back(root);
    return;
  }
  int top = (h + 1) / 2, bottom = h - top;
  veb(t, root, top, out);
  Indices frontier{root};  // the nodes `top - 1` levels below root
  for (int d = 1; d < top; ++d) {
    Indices next;
    for (std::uint32_t u : frontier)
      for (std::uint32_t c : t.nodes[u].children) next.push_back(c);
    frontier.swap(next);
  }
  for (std::uint32_t u : frontier)
    for (std::uint32_t c : t.nodes[u].children) veb(t, c, bottom, out);
}

}  // namespace layout_detail

// The nodes in the order they would be laid out in memory. Orders other than `built` lay out one skip level after
// the other, lowest first; the tower orders instead put every copy of a cell (the node reached by following `down`
// from each higher level) right after its level-0 node, with level 0 itself in dfs or veb order.
inline std::vector<std::uint32_t> make_order(const NodeTable& t, Order order) {
  using namespace layout_detail;
  Indices out;
  out.reserve(t.nodes.size());
  if (order == Order::Built) {
    for (std::uint32_t i = 0; i < t.nodes.size(); ++i) out.push_back(i);
    std::stable_sort(out.begin(), out.end(),
                     [&](std::uint32_t a, std::uint32_t b) { return t.nodes[a].addr < t.nodes[b].addr; });
    return out;
  }
  auto level_order = [&](std::uint32_t root, bool use_veb, Indices* dst) {
    if (use_veb)
      veb(t, root, height(t, root), dst);
    else
      dfs(t, root, dst);
  };
  if (order == Order::Bfs || order == Order::Dfs || order == Order::Veb) {
    for (std::uint32_t root : t.roots) {
      if (order == Order::Bfs)
        bfs(t, root, &out);
      else
        level_order(root, order == Order::Veb, &out);
    }
    return out;
  }
  // Towers: group the nodes of levels above 0 by the level-0 node at the end of their `down` chain.
  Indices base_order;
  level_order(t.roots[0], order == Order::TowerVeb, &base_order);
  std::vector<Indices> tower(t.nodes.size());
  for (std::size_t level = 1; level < t.roots.size(); ++level) {
    Indices nodes;
    bfs(t, t.roots[level], &nodes);
    for (std::uint32_t n : nodes) {
      std::uint32_t b = n;
      while (t.nodes[b].down != kNone) b = t.nodes[b].down;
      tower[b].push_back(n);
    }
  }
  for (std::uint32_t b : base_order) {
    out.push_back(b);
    out.insert(out.end(), tower[b].begin(), tower[b].end());
  }
  return out;
}

// Addresses (indexed like t.nodes) when the nodes are packed one after the other in `order` starting at 0: leaves
// take leaf_bytes and every other node node_bytes. A node starts at a multiple of the largest power of two that is at
// most its size, up to 64 (a 64-byte node on a block boundary, a 16-byte leaf on a multiple of 16), as an allocator
// would place it; the gaps this leaves are counted in packed_bytes.
inline std::uint64_t node_align(std::uint32_t bytes) { return std::min<std::uint64_t>(std::bit_floor(bytes), 64); }

inline std::vector<std::uint64_t> pack(const NodeTable& t, const std::vector<std::uint32_t>& order,
                                       std::uint32_t leaf_bytes, std::uint32_t node_bytes) {
  std::vector<std::uint64_t> addr(t.nodes.size(), 0);
  std::uint64_t next = 0;
  for (std::uint32_t i : order) {
    std::uint32_t size = t.nodes[i].leaf ? leaf_bytes : node_bytes;
    std::uint64_t a = node_align(size);
    next = (next + a - 1) / a * a;
    addr[i] = next;
    next += size;
  }
  return addr;
}

// Total bytes of a packing in `order`, gaps included.
inline std::uint64_t packed_bytes(const NodeTable& t, const std::vector<std::uint32_t>& order, std::uint32_t leaf_bytes,
                                  std::uint32_t node_bytes) {
  auto addr = pack(t, order, leaf_bytes, node_bytes);
  std::uint64_t end = 0;
  for (std::uint32_t i : order)
    end = std::max<std::uint64_t>(end, addr[i] + (t.nodes[i].leaf ? leaf_bytes : node_bytes));
  return end;
}

// The trace for the new layout. An access keeps its offset inside its node, moved back if it would run past the
// new, smaller node end. Accesses to nodes that are not in the table (allocated or freed during the trace) keep
// their address.
inline std::vector<Event> remap(const std::vector<Event>& events, const NodeTable& t,
                                const std::vector<std::uint64_t>& new_addr, std::uint32_t leaf_bytes,
                                std::uint32_t node_bytes) {
  std::vector<Event> out = events;
  for (Event& e : out) {
    auto it = t.by_id.find(e.node);
    if (it == t.by_id.end()) continue;
    const LayoutNode& n = t.nodes[it->second];
    std::uint64_t size = n.leaf ? leaf_bytes : node_bytes;
    std::uint64_t offset = e.addr >= n.addr ? e.addr - n.addr : 0;
    std::uint64_t bytes = std::min<std::uint64_t>(e.size, size);
    if (offset + bytes > size) offset = size - bytes;
    e.addr = new_addr[it->second] + offset;
    e.size = static_cast<std::uint16_t>(bytes);
  }
  return out;
}

}  // namespace sqt
