#pragma once
// Column-oriented dump of every node of a tree, for GET /api/tree. Works for every tree class that has
// `for_each_node`: the baseline (whose nodes carry `raw_*` getters and real parent and down pointers) and the compact
// trees (whose for_each_node hands out a NodeView). Each node is reported with its own address and size, so a layout
// that packs several nodes into one cache line shows up as several nodes with neighbouring addresses.

#include <cstdint>
#include <nlohmann/json.hpp>
#include <unordered_map>

#include "sqt/point.hpp"

namespace sqt {

template <class Tree>
nlohmann::json tree_dump(const Tree& tree) {
  using Node = typename Tree::Node;
  constexpr double kUnit = 1.0 / 4294967296.0;  // grid coordinate -> [0, 1)
  using nlohmann::json;
  json id = json::array(), level = json::array(), k = json::array(), x = json::array(), y = json::array(),
       z = json::array(), addr = json::array(), size = json::array(), parent = json::array(), down = json::array();
  std::unordered_map<std::uint32_t, std::int64_t> parent_of;  // for trees that do not store the parent
  tree.for_each_node([&](const auto& n) {
    id.push_back(n.raw_id());
    level.push_back(n.raw_level());
    k.push_back(n.raw_k());
    x.push_back(static_cast<double>(n.raw_corner()[0]) * kUnit);
    y.push_back(static_cast<double>(n.raw_corner()[1]) * kUnit);
    if constexpr (std::tuple_size_v<std::decay_t<decltype(n.raw_corner())>> >= 3)
      z.push_back(static_cast<double>(n.raw_corner()[2]) * kUnit);
    if constexpr (requires { n.raw_parent(); }) {
      // The baseline node: its address is the object's, its links are pointers.
      addr.push_back(reinterpret_cast<std::uint64_t>(&n));
      size.push_back(sizeof(Node));
      parent.push_back(n.raw_parent() ? static_cast<std::int64_t>(n.raw_parent()->raw_id()) : -1);
      down.push_back(n.raw_down() ? static_cast<std::int64_t>(n.raw_down()->raw_id()) : -1);
    } else {
      // A NodeView: `addr` is where the node sits, links are references. The compact trees do not store the parent;
      // a parent is always visited before its children, so it is known by the time a child comes.
      addr.push_back(n.addr);
      if constexpr (requires { Tree::kLeafBytes; })
        size.push_back(n.raw_leaf() ? Tree::kLeafBytes : sizeof(Node));
      else
        size.push_back(sizeof(Node));
      auto it = parent_of.find(n.raw_id());
      parent.push_back(it == parent_of.end() ? -1 : it->second);
      down.push_back(n.down == Tree::kNil ? -1 : static_cast<std::int64_t>(n.down));
      for (auto c : n.child)
        if (c != Tree::kNil) parent_of[c] = n.raw_id();
    }
  });
  std::size_t leaf_bytes = sizeof(Node);
  if constexpr (requires { Tree::kLeafBytes; }) leaf_bytes = Tree::kLeafBytes;
  nlohmann::json out = {{"levels", tree.levels()},
                        {"node_bytes", sizeof(Node)},
                        {"leaf_bytes", leaf_bytes},
                        {"coord_bits", kCoordBits},
                        {"id", id},
                        {"level", level},
                        {"k", k},
                        {"x", x},
                        {"y", y},
                        {"addr", addr},
                        {"size", size},
                        {"parent", parent},
                        {"down", down}};
  if (!z.empty()) out["z"] = z;  // 3D trees only
  return out;
}

}  // namespace sqt
