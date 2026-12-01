#pragma once
// Integer grid geometry shared by every tree variant.
//
// Points live on a 2^32 grid per axis. A quadtree cell is an aligned cube
// {corner, k} of side 2^k, so a point is exactly a cell with k == 0 and the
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

// Cells are aligned, so the low k bits of a coordinate inside the cell vary freely and the bits above k are the
// same as in the corner. XOR marks the bits where corner and p differ; shifting right by k drops the free low
// bits; anything left means p differs from the cell in a bit that matters. Example, k = 3, corner = 16
// (0001'0000): p = 21 (0001'0101) -> (16 ^ 21) >> 3 = 0, inside; p = 24 (0001'1000) -> (16 ^ 24) >> 3 = 1, outside.
// Every axis must pass. A shift by 32 or more is undefined, hence the root case.
template <std::size_t D>
inline bool cell_contains(const Point<D>& corner, int k, const Point<D>& p) {
  if (k >= kCoordBits) return true;
  for (std::size_t d = 0; d < D; ++d)
    if ((corner[d] ^ p[d]) >> k) return false;
  return true;
}

// Index of the child quadrant of a cell of side 2^k (k >= 1) that holds p. Bit k-1 of each coordinate says
// whether p is in the lower or upper half on that axis; axis d contributes bit d of the index.
template <std::size_t D>
inline int quadrant(const Point<D>& p, int k) {
  int q = 0;
  for (std::size_t d = 0; d < D; ++d) q |= static_cast<int>((p[d] >> (k - 1)) & 1u) << d;
  return q;
}

// log2 side of the smallest aligned cell containing both points (0 if equal). The points share a cell of side
// 2^k exactly when they agree on every bit from k upwards, so k is the position just above the highest bit where
// they differ: the bit width of the OR of the per-axis XORs.
template <std::size_t D>
inline int enclosing_k(const Point<D>& a, const Point<D>& b) {
  Coord x = 0;
  for (std::size_t d = 0; d < D; ++d) x |= a[d] ^ b[d];
  return std::bit_width(x);
}

// Origin of the cell of side 2^k containing p: clear the low k bits of every coordinate.
template <std::size_t D>
inline Point<D> align(const Point<D>& p, int k) {
  Point<D> o{};
  if (k >= kCoordBits) return o;
  for (std::size_t d = 0; d < D; ++d) o[d] = (p[d] >> k) << k;
  return o;
}

// The inclusive box of the cell {corner, k}. 64-bit so that corner + 2^32 - 1 does not wrap.
template <std::size_t D>
inline Box<D> cell_box(const Point<D>& corner, int k) {
  Box<D> b;
  for (std::size_t d = 0; d < D; ++d) {
    b.lo[d] = corner[d];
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

// True if `inner` lies entirely within `outer`.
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

// Squared Euclidean distance between two points, in double (exact enough for a 2^32 grid; no square root needed
// for comparisons).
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

// Squared distance from a point to the farthest point of a box.
template <std::size_t D>
inline double far_dist2(const Point<D>& p, const Box<D>& b) {
  double s = 0;
  for (std::size_t d = 0; d < D; ++d) {
    std::int64_t v = p[d];
    std::int64_t t = std::max(v - b.lo[d], b.hi[d] - v);
    s += static_cast<double>(t) * static_cast<double>(t);
  }
  return s;
}

// The query region of the paper's range query: a ball with centre c, and the ball grown by eps times its radius.
template <std::size_t D>
struct Ball {
  Point<D> c;
  double r2;      // squared radius
  double outer2;  // squared radius of the grown ball
};

// True if the part of cell `p` inside the ball lies inside `ch`, a cell within p: no point of p outside ch is in the
// ball. Checked exactly on the integer grid, one slab of p \ ch per axis and side.
template <std::size_t D>
inline bool covers_same_part(const Box<D>& p, const Box<D>& ch, const Ball<D>& b) {
  for (std::size_t d = 0; d < D; ++d) {
    if (ch.lo[d] > p.lo[d]) {
      Box<D> s = p;
      s.hi[d] = ch.lo[d] - 1;
      if (dist2(b.c, s) <= b.r2) return false;
    }
    if (ch.hi[d] < p.hi[d]) {
      Box<D> s = p;
      s.lo[d] = ch.hi[d] + 1;
      if (dist2(b.c, s) <= b.r2) return false;
    }
  }
  return true;
}

}  // namespace sqt
