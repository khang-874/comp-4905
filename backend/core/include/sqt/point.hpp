#pragma once
// Integer grid geometry shared by every tree variant.
//
// Points live on a 2^32 grid per axis. A quadtree cell is an aligned cube
// {origin, k} of side 2^k, so a point is exactly a cell with k == 0 and the
// whole domain is the cell with k == kCoordBits.

#include <algorithm>
#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>

namespace sqt {

using Coord = std::uint32_t;
inline constexpr int kCoordBits = 32;
inline constexpr std::int64_t kCoordMax = (std::int64_t{1} << kCoordBits) - 1;

template <std::size_t D>
using Point = std::array<Coord, D>;

// Axis-aligned box with inclusive bounds. Signed 64-bit so a query box can be
// expanded past the domain without wrapping.
template <std::size_t D>
struct Box {
  std::array<std::int64_t, D> lo, hi;
};

template <std::size_t D>
inline bool cell_contains(const Point<D>& origin, int k, const Point<D>& p) {
  if (k >= kCoordBits) return true;
  for (std::size_t d = 0; d < D; ++d)
    if ((origin[d] ^ p[d]) >> k) return false;
  return true;
}

// Index of the child quadrant of a cell of side 2^k (k >= 1) that holds p.
template <std::size_t D>
inline int quadrant(const Point<D>& p, int k) {
  int q = 0;
  for (std::size_t d = 0; d < D; ++d) q |= static_cast<int>((p[d] >> (k - 1)) & 1u) << d;
  return q;
}

// log2 side of the smallest aligned cell containing both points (0 if equal).
template <std::size_t D>
inline int enclosing_k(const Point<D>& a, const Point<D>& b) {
  Coord x = 0;
  for (std::size_t d = 0; d < D; ++d) x |= a[d] ^ b[d];
  return std::bit_width(x);
}

template <std::size_t D>
inline Point<D> align(const Point<D>& p, int k) {
  Point<D> o{};
  if (k >= kCoordBits) return o;
  for (std::size_t d = 0; d < D; ++d) o[d] = (p[d] >> k) << k;
  return o;
}

template <std::size_t D>
inline Box<D> cell_box(const Point<D>& origin, int k) {
  Box<D> b;
  for (std::size_t d = 0; d < D; ++d) {
    b.lo[d] = origin[d];
    b.hi[d] = b.lo[d] + (std::int64_t{1} << k) - 1;
  }
  return b;
}

template <std::size_t D>
inline bool box_contains(const Box<D>& b, const Point<D>& p) {
  for (std::size_t d = 0; d < D; ++d)
    if (p[d] < b.lo[d] || p[d] > b.hi[d]) return false;
  return true;
}

template <std::size_t D>
inline bool box_inside(const Box<D>& outer, const Box<D>& inner) {
  for (std::size_t d = 0; d < D; ++d)
    if (inner.lo[d] < outer.lo[d] || inner.hi[d] > outer.hi[d]) return false;
  return true;
}

template <std::size_t D>
inline bool box_disjoint(const Box<D>& a, const Box<D>& b) {
  for (std::size_t d = 0; d < D; ++d)
    if (a.hi[d] < b.lo[d] || b.hi[d] < a.lo[d]) return true;
  return false;
}

template <std::size_t D>
inline double dist2(const Point<D>& a, const Point<D>& b) {
  double s = 0;
  for (std::size_t d = 0; d < D; ++d) {
    double t = static_cast<double>(a[d]) - static_cast<double>(b[d]);
    s += t * t;
  }
  return s;
}

// Squared distance from a point to the nearest point of a box.
template <std::size_t D>
inline double dist2(const Point<D>& p, const Box<D>& b) {
  double s = 0;
  for (std::size_t d = 0; d < D; ++d) {
    std::int64_t v = p[d];
    std::int64_t t = v < b.lo[d] ? b.lo[d] - v : (v > b.hi[d] ? v - b.hi[d] : 0);
    s += static_cast<double>(t) * static_cast<double>(t);
  }
  return s;
}

}  // namespace sqt
