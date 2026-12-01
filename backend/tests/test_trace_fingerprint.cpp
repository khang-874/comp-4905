// Trace fingerprints: for every tree variant, dimension, distribution and operation kind, a fixed-seed batch of
// operations is traced on the arena allocator and hashed. The hash covers the sequence of traced memory accesses
// (node id, size, skip level, access kind, position inside the 64-byte line, the operation they belong to, and a
// first-seen index in place of the absolute address, which changes from run to run) and the answers returned.
// A refactor of the tree algorithms must leave every hash unchanged, because the simulated cache results are a
// function of exactly this sequence.
//
//   sqt_trace_fingerprint_tests <golden-file>             compare with the stored fingerprints
//   sqt_trace_fingerprint_tests <golden-file> --record    rewrite the golden file from the current code

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <map>
#include <optional>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

#include "sqt/allocator.hpp"
#include "sqt/compact32_quadtree.hpp"
#include "sqt/compact_quadtree.hpp"
#include "sqt/skip_quadtree.hpp"
#include "sqt/tracer.hpp"
#include "sqt/workload.hpp"

using namespace sqt;

namespace {

constexpr std::size_t kN = 3000;   // points in the built tree
constexpr std::size_t kOps = 300;  // operations per batch
constexpr double kEps = 0.1;
constexpr std::uint64_t kSeed = 7;

struct Case {
  std::string variant, dist, op;
  int dim;
  std::uint64_t hash;
  std::uint64_t events;
};

class Fnv {
 public:
  void u64(std::uint64_t v) {
    for (int i = 0; i < 8; ++i) {
      h_ ^= (v >> (8 * i)) & 0xff;
      h_ *= 1099511628211ull;
    }
  }
  std::uint64_t value() const { return h_; }

 private:
  std::uint64_t h_ = 14695981039346656037ull;
};

// Hashes the whole trace of one batch (events and operation records), then the answers.
std::pair<std::uint64_t, std::uint64_t> fingerprint(const RecordingTracer& t, const std::vector<std::uint64_t>& answers,
                                                    bool address_identity) {
  Fnv h;
  std::unordered_map<std::uint64_t, std::uint64_t> first_seen, first_line;
  h.u64(t.events.size());
  for (const Event& e : t.events) {
    // Whether two events touch the same address, and whether they touch the same 64-byte line (which nodes share a
    // line is what a layout changes). Skipped for a batch that contains a rebuild: the old pool is freed and a new
    // one allocated, and the allocator may or may not hand back the same pages, so the node id stands in.
    if (address_identity) {
      h.u64(first_seen.emplace(e.addr, first_seen.size()).first->second);
      h.u64(first_line.emplace(e.addr >> 6, first_line.size()).first->second);
    }
    h.u64(e.addr & 63);
    h.u64(e.node);
    h.u64(e.op);
    h.u64(e.size);
    h.u64(e.level);
    h.u64(e.access);
  }
  h.u64(t.ops.size());
  for (const OpRecord& o : t.ops) {
    h.u64(static_cast<std::uint64_t>(o.type));
    h.u64(o.first);
    h.u64(o.count);
  }
  h.u64(answers.size());
  for (std::uint64_t a : answers) h.u64(a);
  return {h.value(), t.events.size()};
}

template <int D>
void add_points(std::vector<std::uint64_t>& a, const std::vector<Point<D>>& pts) {
  a.push_back(pts.size());
  for (const auto& p : pts)
    for (int d = 0; d < D; ++d) a.push_back(p[d]);
}

// Builds the tree like bench/experiment.cpp does (untraced inserts, threshold 0.5 for tombstones, relayout for tower
// layouts), then runs the batches in a fixed order; each batch is traced alone.
template <int D, template <int, class> class TreeT>
void run_variant(const std::string& variant, const std::string& dist, std::vector<Case>& out) {
  using Tree = TreeT<D, RecordingTracer>;
  auto pts = generate_points<D>(dist, kN, kSeed);
  auto fresh = generate_points<D>(dist, kOps, kSeed + 1);  // mostly new points
  auto uni = generate_queries<D>("uniform", pts, kOps, kSeed + 2);
  auto data = generate_queries<D>("data", pts, kOps, kSeed + 3);

  auto alloc = make_allocator("arena", sizeof(typename Tree::Node), 4 * kN + 4 * kOps, kSeed);
  RecordingTracer tracer;
  tracer.enabled = false;
  Tree tree(*alloc, tracer, kSeed);
  if constexpr (requires { tree.set_rebuild_threshold(0.5); }) tree.set_rebuild_threshold(0.5);
  for (const auto& p : pts) tree.insert(p);
  if constexpr (requires { Tree::kRelayoutAfterBuild; })
    if (Tree::kRelayoutAfterBuild) tree.relayout();

  auto batch = [&](const char* op, auto&& body, bool address_identity = true) {
    tracer.clear();
    tracer.enabled = true;
    std::vector<std::uint64_t> answers;
    body(answers);
    tracer.enabled = false;
    auto [hash, events] = fingerprint(tracer, answers, address_identity);
    out.push_back({variant, dist, op, D, hash, events});
  };

  // Searches: half stored points, half random ones.
  batch("locate", [&](auto& a) {
    for (std::size_t i = 0; i < kOps; ++i) a.push_back(tree.contains(i % 2 ? uni[i] : data[i]));
  });
  // Inserts: new points and duplicates of stored ones.
  batch("insert", [&](auto& a) {
    for (std::size_t i = 0; i < kOps; ++i) a.push_back(tree.insert(i % 2 ? fresh[i] : data[i]));
    a.push_back(tree.size());
  });
  // Erases: present points and absent random ones (a repeated point is absent the second time).
  batch("erase", [&](auto& a) {
    for (std::size_t i = 0; i < kOps; ++i) a.push_back(tree.erase(i % 2 ? uni[i] : pts[i * 7 % kN]));
    a.push_back(tree.size());
  });
  // Erase then insert the same point (for tombstones: revives or re-adds a dead leaf).
  batch("reinsert", [&](auto& a) {
    for (std::size_t i = 0; i < kOps / 2; ++i) {
      const auto& p = pts[(i * 13 + 1) % kN];
      a.push_back(tree.erase(p));
      a.push_back(tree.insert(p));
    }
    a.push_back(tree.size());
  });

  const double fracs[2] = {0.01, 0.10};
  const char* tags[2] = {"1", "10"};
  for (int f = 0; f < 2; ++f) {
    const double side = fracs[f];
    batch((std::string("range") + tags[f]).c_str(), [&](auto& a) {
      for (std::size_t i = 0; i < kOps; ++i) {
        std::vector<Point<D>> res;
        a.push_back(tree.approx_range(box_around<D>(data[i], side), kEps, &res));
        add_points<D>(a, res);
      }
    });
    const double r = side * 0.5 * static_cast<double>(kCoordMax);
    batch((std::string("ball") + tags[f]).c_str(), [&](auto& a) {
      for (std::size_t i = 0; i < kOps; ++i) {
        std::vector<Point<D>> res;
        a.push_back(tree.approx_range_ball(data[i], r, kEps, &res));
        add_points<D>(a, res);
      }
    });
    batch((std::string("critical") + tags[f]).c_str(), [&](auto& a) {
      for (std::size_t i = 0; i < kOps; ++i) {
        std::vector<Point<D>> res;
        std::vector<std::pair<Point<D>, int>> crit;
        a.push_back(tree.approx_range_ball_critical(data[i], r, kEps, &res, &crit));
        add_points<D>(a, res);
        a.push_back(crit.size());
        for (const auto& [corner, k] : crit) {
          for (int d = 0; d < D; ++d) a.push_back(corner[d]);
          a.push_back(static_cast<std::uint64_t>(k));
        }
      }
    });
  }
  batch("nn", [&](auto& a) {
    for (std::size_t i = 0; i < kOps; ++i) {
      auto r = tree.approx_nn(i % 2 ? uni[i] : data[i], kEps);
      a.push_back(r.has_value());
      if (r)
        for (int d = 0; d < D; ++d) a.push_back((*r)[d]);
    }
  });

  // Tombstone trees: erase enough points to cross the rebuild threshold (the rebuild is part of the trace).
  if constexpr (requires {
                  tree.set_rebuild_threshold(0.5);
                  tree.auto_rebuilds();
                }) {
    if (variant != "tombstone32") return;
    tree.set_rebuild_threshold(0.1);
    const std::size_t before = tree.auto_rebuilds();
    batch(
        "erase_rebuild",
        [&](auto& a) {
          for (std::size_t i = 0; i < 600; ++i) a.push_back(tree.erase(pts[(i * 5 + 2) % kN]));
          a.push_back(tree.size());
          a.push_back(tree.auto_rebuilds());
        },
        false);
    if (tree.auto_rebuilds() == before) {
      std::printf("FAIL %s %d %s: erase_rebuild did not cross the rebuild threshold\n", variant.c_str(), D,
                  dist.c_str());
      std::exit(1);
    }
    batch("nn_after_rebuild", [&](auto& a) {
      for (std::size_t i = 0; i < 100; ++i) {
        auto r = tree.approx_nn(data[i], kEps);
        a.push_back(r.has_value());
        if (r)
          for (int d = 0; d < D; ++d) a.push_back((*r)[d]);
      }
    });
  }
}

template <int D>
void run_dim(std::vector<Case>& out) {
  for (const char* dist : {"uniform", "clustered"}) {
    run_variant<D, SkipQuadtree>("baseline", dist, out);
    run_variant<D, CompactSkipQuadtree>("compact", dist, out);
    run_variant<D, Compact32SkipQuadtree>("compact32", dist, out);
    run_variant<D, Tower32SkipQuadtree>("tower32", dist, out);
    run_variant<D, Tombstone32SkipQuadtree>("tombstone32", dist, out);
  }
}

std::string key(const Case& c) { return c.variant + " " + std::to_string(c.dim) + " " + c.dist + " " + c.op; }

std::string line(const Case& c) {
  char buf[64];
  std::snprintf(buf, sizeof buf, "%016llx %llu", static_cast<unsigned long long>(c.hash),
                static_cast<unsigned long long>(c.events));
  return key(c) + " " + buf;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::printf("usage: %s <golden-file> [--record]\n", argv[0]);
    return 2;
  }
  const std::string path = argv[1];
  const bool record = argc > 2 && std::strcmp(argv[2], "--record") == 0;

  std::vector<Case> cases;
  run_dim<2>(cases);
  run_dim<3>(cases);

  if (record) {
    std::ofstream f(path);
    for (const Case& c : cases) f << line(c) << "\n";
    std::printf("recorded %zu cases to %s\n", cases.size(), path.c_str());
    return f ? 0 : 1;
  }

  std::map<std::string, std::string> golden;  // key -> "hash events"
  {
    std::ifstream f(path);
    if (!f) {
      std::printf("FAIL cannot read %s (record it with --record)\n", path.c_str());
      return 1;
    }
    std::string l;
    while (std::getline(f, l)) {
      std::istringstream s(l);
      std::string v, d, dist, op, hash, ev;
      if (!(s >> v >> d >> dist >> op >> hash >> ev)) continue;
      golden[v + " " + d + " " + dist + " " + op] = hash + " " + ev;
    }
  }
  int failures = 0;
  for (const Case& c : cases) {
    auto it = golden.find(key(c));
    const std::string now = line(c).substr(key(c).size() + 1);
    if (it == golden.end()) {
      std::printf("FAIL %s: no stored fingerprint (now %s)\n", key(c).c_str(), now.c_str());
      ++failures;
    } else {
      if (it->second != now) {
        std::printf("FAIL %s: the traced access sequence changed; simulated results would change (stored %s, now %s)\n",
                    key(c).c_str(), it->second.c_str(), now.c_str());
        ++failures;
      }
      golden.erase(it);
    }
  }
  for (const auto& [k, v] : golden) {
    std::printf("FAIL %s: stored fingerprint has no case in the test\n", k.c_str());
    ++failures;
  }
  if (failures) {
    std::printf("%d of %zu fingerprints differ\n", failures, cases.size());
    return 1;
  }
  std::printf("all %zu trace fingerprints match\n", cases.size());
  return 0;
}
