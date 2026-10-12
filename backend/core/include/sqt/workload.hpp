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
  static const std::vector<std::string> names{"uniform", "clustered", "diagonal", "nested"};
  return names;
}

inline Coord to_coord(double unit) {
  double v = std::clamp(unit, 0.0, 1.0) * static_cast<double>(kCoordMax);
  return static_cast<Coord>(v);
}

// uniform:   independent uniform coordinates.
// clustered: 16 Gaussian clusters, sigma 1% of the domain.
// diagonal:  points within 0.1% of the main diagonal.
// nested:    density doubles at every scale towards the origin, which forces
//            long chains and the deepest trees.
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
// skipped. Coordinates are rescaled so the bounding box fills the domain.
template <int D>
std::vector<Point<D>> load_points_csv(const std::string& path) {
  std::ifstream in(path);
  std::vector<std::array<double, D>> raw;
  std::string line;
  while (std::getline(in, line)) {
    std::replace(line.begin(), line.end(), ',', ' ');
    std::istringstream ss(line);
    std::array<double, D> v;
    bool ok = true;
    for (int d = 0; d < D && ok; ++d) ok = static_cast<bool>(ss >> v[d]);
    if (ok) raw.push_back(v);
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

}  // namespace sqt
