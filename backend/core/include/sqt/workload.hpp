#pragma once
// Seeded point and query generators.

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <limits>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#include "sqt/point.hpp"

namespace sqt {

inline const std::vector<std::string>& distribution_names() {
  static const std::vector<std::string> names{"uniform",     "clustered", "diagonal", "nested", "gaussian",
                                              "exponential", "grid",      "ring",     "zipf"};
  return names;
}

// Maps a fraction of the domain (clamped to [0, 1]) to a grid coordinate.
inline Coord to_coord(double unit) {
  double v = std::clamp(unit, 0.0, 1.0) * static_cast<double>(kCoordMax);
  return static_cast<Coord>(v);
}

// uniform:   independent uniform coordinates.
// clustered: 16 Gaussian clusters, sigma 1% of the domain.
// diagonal:  points within 0.1% of the main diagonal.
// nested:    density doubles at every scale towards the origin, which forces
//            long chains and the deepest trees.
// gaussian:  every coordinate independent and normal, mean 0.5, sd 0.1 of the domain: one dense middle.
// exponential: every coordinate exponential with mean 0.1: density falls smoothly from the origin corner.
// grid:      a regular lattice of ceil(n^(1/D))^D positions, n of them in random order. No two points coincide.
// ring:      points within 0.2% of a sphere of radius 0.4 around the centre (a circle in 2D).
// zipf:      32 Gaussian clusters (sd 1% of the domain) chosen with probability proportional to 1/rank:
//            a few huge ones and many tiny ones.
// Returns an empty vector for an unknown name. Duplicates are possible.
template <int D>
std::vector<Point<D>> generate_points(const std::string& dist, std::size_t n, std::uint64_t seed) {
  std::mt19937_64 rng(seed);
  std::uniform_real_distribution<double> uni(0.0, 1.0);
  std::vector<Point<D>> pts;
  pts.reserve(n);
  if (dist == "uniform") {
    for (std::size_t i = 0; i < n; ++i) {
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = static_cast<Coord>(rng());
      pts.push_back(p);
    }
  } else if (dist == "clustered") {
    const int clusters = 16;
    std::vector<std::array<double, D>> centers(clusters);
    for (auto& c : centers)
      for (int d = 0; d < D; ++d) c[d] = 0.1 + 0.8 * uni(rng);
    std::normal_distribution<double> gauss(0.0, 0.01);
    for (std::size_t i = 0; i < n; ++i) {
      const auto& c = centers[rng() % clusters];
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = to_coord(c[d] + gauss(rng));
      pts.push_back(p);
    }
  } else if (dist == "diagonal") {
    std::uniform_real_distribution<double> noise(-0.001, 0.001);
    for (std::size_t i = 0; i < n; ++i) {
      double t = uni(rng);
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = to_coord(t + noise(rng));
      pts.push_back(p);
    }
  } else if (dist == "gaussian") {
    std::normal_distribution<double> gauss(0.5, 0.1);
    for (std::size_t i = 0; i < n; ++i) {
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = to_coord(gauss(rng));
      pts.push_back(p);
    }
  } else if (dist == "exponential") {
    std::exponential_distribution<double> expo(10.0);
    for (std::size_t i = 0; i < n; ++i) {
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = to_coord(expo(rng));
      pts.push_back(p);
    }
  } else if (dist == "grid") {
    // m positions per axis, the lattice point i has the digits of i in base m as its indices.
    std::size_t m = 1;
    while (true) {
      std::size_t cells = 1;
      for (int d = 0; d < D; ++d) cells *= m;
      if (cells >= n) break;
      ++m;
    }
    for (std::size_t i = 0; i < n; ++i) {
      std::size_t rest = i;
      Point<D> p;
      for (int d = 0; d < D; ++d) {
        p[d] = to_coord((static_cast<double>(rest % m) + 0.5) / static_cast<double>(m));
        rest /= m;
      }
      pts.push_back(p);
    }
    std::shuffle(pts.begin(), pts.end(), rng);
  } else if (dist == "ring") {
    std::normal_distribution<double> gauss(0.0, 1.0);
    std::uniform_real_distribution<double> radial(-0.002, 0.002);
    for (std::size_t i = 0; i < n; ++i) {
      double v[D];
      double len = 0;
      for (int d = 0; d < D; ++d) {
        v[d] = gauss(rng);
        len += v[d] * v[d];
      }
      len = std::sqrt(len);
      if (len == 0) len = 1;
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = to_coord(0.5 + (0.4 + radial(rng)) * v[d] / len);
      pts.push_back(p);
    }
  } else if (dist == "zipf") {
    const int clusters = 32;
    std::vector<std::array<double, D>> centers(clusters);
    for (auto& c : centers)
      for (int d = 0; d < D; ++d) c[d] = 0.1 + 0.8 * uni(rng);
    std::vector<double> weight(clusters);
    for (int k = 0; k < clusters; ++k) weight[k] = 1.0 / (k + 1);
    std::discrete_distribution<int> pick(weight.begin(), weight.end());
    std::normal_distribution<double> gauss(0.0, 0.01);
    for (std::size_t i = 0; i < n; ++i) {
      const auto& c = centers[pick(rng)];
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = to_coord(c[d] + gauss(rng));
      pts.push_back(p);
    }
  } else if (dist == "nested") {
    for (std::size_t i = 0; i < n; ++i) {
      int shift = static_cast<int>(rng() % (kCoordBits - 2));
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = static_cast<Coord>(rng()) >> shift;
      pts.push_back(p);
    }
  }
  return pts;
}

// One point per line, D comma- or space-separated numbers; other lines are
// skipped. Coordinates are rescaled so the bounding box fills the domain, unless the file contains the line
// `# sqt-grid 4294967296`: then the numbers are grid coordinates already (scripts/prepare_geonames.py writes it) and
// are only clamped to the domain, so distances keep their meaning and the data may leave most of the domain empty.
template <int D>
std::vector<Point<D>> load_points_csv(const std::string& path) {
  std::ifstream in(path);
  std::vector<std::array<double, D>> raw;
  std::string line;
  bool on_grid = false;
  while (std::getline(in, line)) {
    if (line.rfind("# sqt-grid", 0) == 0) {
      on_grid = true;
      continue;
    }
    std::replace(line.begin(), line.end(), ',', ' ');
    std::istringstream ss(line);
    std::array<double, D> v;
    bool ok = true;
    for (int d = 0; d < D && ok; ++d) ok = static_cast<bool>(ss >> v[d]);
    if (ok) raw.push_back(v);
  }
  if (on_grid) {
    std::vector<Point<D>> pts;
    pts.reserve(raw.size());
    for (const auto& v : raw) {
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = to_coord(v[d] / static_cast<double>(kCoordMax));
      pts.push_back(p);
    }
    return pts;
  }
  std::array<double, D> lo, hi;
  lo.fill(std::numeric_limits<double>::infinity());
  hi.fill(-std::numeric_limits<double>::infinity());
  for (const auto& v : raw)
    for (int d = 0; d < D; ++d) {
      lo[d] = std::min(lo[d], v[d]);
      hi[d] = std::max(hi[d], v[d]);
    }
  std::vector<Point<D>> pts;
  pts.reserve(raw.size());
  for (const auto& v : raw) {
    Point<D> p;
    for (int d = 0; d < D; ++d) p[d] = to_coord(hi[d] > lo[d] ? (v[d] - lo[d]) / (hi[d] - lo[d]) : 0.5);
    pts.push_back(p);
  }
  return pts;
}

// Query points. "data" draws stored points (successful searches, queries that
// follow the data density); anything else draws uniformly from the domain.
template <int D>
std::vector<Point<D>> generate_queries(const std::string& mode, const std::vector<Point<D>>& data, std::size_t n,
                                       std::uint64_t seed) {
  std::mt19937_64 rng(seed);
  std::vector<Point<D>> qs;
  qs.reserve(n);
  for (std::size_t i = 0; i < n; ++i) {
    if (mode == "data" && !data.empty()) {
      qs.push_back(data[rng() % data.size()]);
    } else {
      Point<D> p;
      for (int d = 0; d < D; ++d) p[d] = static_cast<Coord>(rng());
      qs.push_back(p);
    }
  }
  return qs;
}

// Cube of side `frac` of the domain centred on c.
template <int D>
Box<D> box_around(const Point<D>& c, double frac) {
  auto half = static_cast<std::int64_t>(frac * 0.5 * static_cast<double>(kCoordMax));
  Box<D> b;
  for (int d = 0; d < D; ++d) {
    b.lo[d] = static_cast<std::int64_t>(c[d]) - half;
    b.hi[d] = static_cast<std::int64_t>(c[d]) + half;
  }
  return b;
}

// The window of a map view: centred on c, `w` and `h` of the domain wide in the first two axes and `w` in every other
// axis, clipped to the domain.
template <int D>
Box<D> window_around(const Point<D>& c, double w, double h) {
  Box<D> b;
  for (int d = 0; d < D; ++d) {
    const double half = 0.5 * (d == 1 ? h : w) * static_cast<double>(kCoordMax);
    b.lo[d] = std::max<std::int64_t>(0, static_cast<std::int64_t>(static_cast<double>(c[d]) - half));
    b.hi[d] = std::min<std::int64_t>(kCoordMax, static_cast<std::int64_t>(static_cast<double>(c[d]) + half));
  }
  return b;
}

// The g^D cells of a heat map over `window`: disjoint boxes (the bounds are inclusive) whose union is the window,
// the first axis varying fastest. Needs g >= 1 and a window at least g cells wide in every axis.
template <int D>
std::vector<Box<D>> heatmap_cells(const Box<D>& window, int g) {
  std::size_t total = 1;
  for (int d = 0; d < D; ++d) total *= static_cast<std::size_t>(g);
  std::vector<Box<D>> cells(total);
  for (std::size_t i = 0; i < total; ++i) {
    std::size_t rest = i;
    for (int d = 0; d < D; ++d) {
      const std::int64_t width = window.hi[d] - window.lo[d] + 1;  // cells in [lo, hi]
      const auto k = static_cast<std::int64_t>(rest % static_cast<std::size_t>(g));
      rest /= static_cast<std::size_t>(g);
      cells[i].lo[d] = window.lo[d] + width * k / g;
      cells[i].hi[d] = window.lo[d] + width * (k + 1) / g - 1;
    }
  }
  return cells;
}

// A point that has moved: p plus a uniform offset of at most `radius` grid units in every axis, clamped to the domain.
template <int D, class Rng>
Point<D> moved_point(const Point<D>& p, std::int64_t radius, Rng& rng) {
  Point<D> q;
  for (int d = 0; d < D; ++d) {
    const std::int64_t off = static_cast<std::int64_t>(rng() % static_cast<std::uint64_t>(2 * radius + 1)) - radius;
    q[d] = static_cast<Coord>(std::clamp<std::int64_t>(static_cast<std::int64_t>(p[d]) + off, 0, kCoordMax));
  }
  return q;
}

}  // namespace sqt
