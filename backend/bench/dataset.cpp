// Point files the user brings: CSV import and validation, the stored form, listing and describing stored files
// (declared in dataset.hpp). Called by the server (upload and dataset endpoints) and by the benchmark loaders.

#include "dataset.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <map>
#include <mutex>
#include <sstream>
#include <unordered_set>

#include "sqt/point.hpp"

namespace sqt {

namespace {

constexpr const char* kStoredHeader = "# sqt-grid 4294967296";
constexpr double kDomain = 4294967296.0;

std::uint64_t splitmix64(std::uint64_t x) {
  x += 0x9e3779b97f4a7c15ULL;
  x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ULL;
  x = (x ^ (x >> 27)) * 0x94d049bb133111ebULL;
  return x ^ (x >> 31);
}

// A grid cell of up to three axes (z is 0 in 2D), as a hashable key.
struct Cell {
  std::uint64_t xy, z;
  bool operator==(const Cell& o) const { return xy == o.xy && z == o.z; }
};
struct CellHash {
  std::size_t operator()(const Cell& c) const {
    return static_cast<std::size_t>(splitmix64(c.xy) ^ (c.z * 0x9e3779b97f4a7c15ULL));
  }
};
Cell cell_key(std::uint64_t x, std::uint64_t y, std::uint64_t z = 0) { return {(x << 32) | y, z}; }

// Splits a line at commas, tabs and spaces.
std::vector<std::string> fields(std::string line) {
  for (char& c : line)
    if (c == ',' || c == '\t') c = ' ';
  std::istringstream ss(line);
  std::vector<std::string> out;
  for (std::string f; ss >> f;) out.push_back(f);
  return out;
}

// True and the value when the whole field is a number (nan and inf count as numbers here; the caller rejects them).
bool parse_number(const std::string& f, double& v) {
  char* end = nullptr;
  v = std::strtod(f.c_str(), &end);
  return end != f.c_str() && *end == '\0';
}

}  // namespace

std::string sha256_hex(const std::string& bytes) {
  static const std::uint32_t K[64] = {
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
  std::uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  std::string msg = bytes;
  const std::uint64_t bits = static_cast<std::uint64_t>(bytes.size()) * 8;
  msg.push_back(static_cast<char>(0x80));
  while (msg.size() % 64 != 56) msg.push_back('\0');
  for (int i = 7; i >= 0; --i) msg.push_back(static_cast<char>((bits >> (8 * i)) & 0xff));
  auto rotr = [](std::uint32_t x, int n) { return (x >> n) | (x << (32 - n)); };
  for (std::size_t off = 0; off < msg.size(); off += 64) {
    std::uint32_t w[64];
    for (int i = 0; i < 16; ++i)
      w[i] = (std::uint32_t(std::uint8_t(msg[off + 4 * i])) << 24) |
             (std::uint32_t(std::uint8_t(msg[off + 4 * i + 1])) << 16) |
             (std::uint32_t(std::uint8_t(msg[off + 4 * i + 2])) << 8) |
             std::uint32_t(std::uint8_t(msg[off + 4 * i + 3]));
    for (int i = 16; i < 64; ++i) {
      std::uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
      std::uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; ++i) {
      std::uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      std::uint32_t ch = (e & f) ^ (~e & g);
      std::uint32_t t1 = hh + S1 + ch + K[i] + w[i];
      std::uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      std::uint32_t mj = (a & b) ^ (a & c) ^ (b & c);
      std::uint32_t t2 = S0 + mj;
      hh = g, g = f, f = e, e = d + t1, d = c, c = b, b = a, a = t1 + t2;
    }
    h[0] += a, h[1] += b, h[2] += c, h[3] += d, h[4] += e, h[5] += f, h[6] += g, h[7] += hh;
  }
  char buf[65];
  for (int i = 0; i < 8; ++i) std::snprintf(buf + 8 * i, 9, "%08x", h[i]);
  return buf;
}

DatasetReport import_csv(std::istream& in, std::ostream& out, std::size_t min_distinct, std::size_t max_bytes) {
  DatasetReport rep;
  std::vector<std::array<double, 3>> raw;
  std::size_t line_no = 0, bytes = 0, columns = 0;
  bool header_possible = true;
  std::string line;
  while (std::getline(in, line)) {
    ++line_no;
    bytes += line.size() + 1;
    if (bytes > max_bytes) throw DatasetError("the file is over the limit of 200 MB");
    if (line_no == 1 && line.compare(0, 3, "\xEF\xBB\xBF") == 0) line.erase(0, 3);
    if (!line.empty() && line.back() == '\r') line.pop_back();
    const auto f = fields(line);
    if (f.empty() || f[0][0] == '#') continue;
    std::vector<double> v(f.size());
    bool numbers = true;
    for (std::size_t i = 0; i < f.size(); ++i) numbers = parse_number(f[i], v[i]) && numbers;
    if (!numbers) {
      if (header_possible) {  // the first line of data that is not numbers is the header
        header_possible = false;
        continue;
      }
      throw DatasetError("line " + std::to_string(line_no) + ": not a number: \"" + line.substr(0, 40) + "\"");
    }
    header_possible = false;
    if (columns == 0) {  // the first data line says whether the file is 2D or 3D
      if (f.size() != 2 && f.size() != 3)
        throw DatasetError("line " + std::to_string(line_no) + ": " + std::to_string(f.size()) + " column" +
                           (f.size() == 1 ? "" : "s") + ", expected 2 (x and y) or 3 (x, y and z)");
      columns = f.size();
    } else if (f.size() != columns) {
      throw DatasetError("line " + std::to_string(line_no) + ": " + std::to_string(f.size()) + " column" +
                         (f.size() == 1 ? "" : "s") + ", but the first line of data has " + std::to_string(columns));
    }
    for (double x : v)
      if (!std::isfinite(x))
        throw DatasetError("line " + std::to_string(line_no) + ": the value is not a finite number");
    raw.push_back({v[0], v[1], columns == 3 ? v[2] : 0.0});
  }
  rep.lines = raw.size();
  if (raw.empty()) throw DatasetError("the file has no data lines: it is empty, or has only a header");
  const int dim = static_cast<int>(columns);
  rep.dim = dim;

  std::array<double, 3> lo{INFINITY, INFINITY, INFINITY}, hi{-INFINITY, -INFINITY, -INFINITY};
  for (const auto& p : raw)
    for (int d = 0; d < dim; ++d) {
      lo[d] = std::min(lo[d], p[d]);
      hi[d] = std::max(hi[d], p[d]);
    }
  double span = 0;
  for (int d = 0; d < dim; ++d) span = std::max(span, hi[d] - lo[d]);
  if (!(span > 0))
    throw DatasetError("all the points are the same: at least " + std::to_string(min_distinct) +
                       " distinct points are needed");

  // One scale for all axes, so the shape of the data is kept.
  struct Row {
    std::uint64_t order, c[3];
  };
  std::vector<Row> kept;
  std::unordered_set<Cell, CellHash> seen;
  seen.reserve(raw.size());
  const double top = static_cast<double>(kCoordMax);
  for (std::size_t i = 0; i < raw.size(); ++i) {
    Row r{splitmix64(i), {0, 0, 0}};
    for (int d = 0; d < dim; ++d)
      r.c[d] = static_cast<std::uint64_t>(std::llround(std::clamp((raw[i][d] - lo[d]) / span, 0.0, 1.0) * top));
    if (seen.insert(cell_key(r.c[0], r.c[1], r.c[2])).second)
      kept.push_back(r);
    else
      ++rep.duplicates;
  }
  rep.distinct = kept.size();
  if (rep.distinct < min_distinct)
    throw DatasetError("only " + std::to_string(rep.distinct) + " distinct points; at least " +
                       std::to_string(min_distinct) + " are needed (a run takes n stored and n held-out points)");
  std::sort(kept.begin(), kept.end(), [](const Row& a, const Row& b) { return a.order < b.order; });

  std::string stored = std::string(kStoredHeader) + "\n";
  std::uint64_t cmin[3] = {~0ULL, ~0ULL, ~0ULL}, cmax[3] = {0, 0, 0};
  for (const auto& r : kept) {
    stored += std::to_string(r.c[0]) + "," + std::to_string(r.c[1]);
    if (dim == 3) stored += "," + std::to_string(r.c[2]);
    stored += "\n";
    for (int d = 0; d < dim; ++d) cmin[d] = std::min(cmin[d], r.c[d]), cmax[d] = std::max(cmax[d], r.c[d]);
  }
  out << stored;
  rep.max_n = rep.distinct / 2;
  rep.lo = lo;
  rep.hi = hi;
  std::uint64_t side = 0;
  for (int d = 0; d < dim; ++d) side = std::max(side, cmax[d] - cmin[d]);
  rep.extent = static_cast<double>(side) / kDomain;
  rep.sha256 = sha256_hex(stored);
  rep.bytes = stored.size();
  return rep;
}

DatasetReport describe_stored(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) throw DatasetError("cannot read " + path);
  std::stringstream all;
  all << f.rdbuf();
  const std::string text = all.str();
  std::istringstream in(text);
  std::string line;
  if (!std::getline(in, line) || line.rfind("# sqt-grid", 0) != 0)
    throw DatasetError(path + " is not in the stored form (its first line is not `# sqt-grid 4294967296`)");
  DatasetReport rep;
  std::unordered_set<Cell, CellHash> seen;
  std::uint64_t cmin[3] = {~0ULL, ~0ULL, ~0ULL}, cmax[3] = {0, 0, 0};
  int dim = 0;
  while (std::getline(in, line)) {
    unsigned long long c[3] = {0, 0, 0};
    const int got = std::sscanf(line.c_str(), "%llu,%llu,%llu", &c[0], &c[1], &c[2]);
    if (got != 2 && got != 3) continue;
    if (dim == 0) dim = got;
    if (got != dim) continue;
    ++rep.lines;
    if (!seen.insert(cell_key(c[0], c[1], c[2])).second) {
      ++rep.duplicates;
      continue;
    }
    for (int d = 0; d < dim; ++d)
      cmin[d] = std::min<std::uint64_t>(cmin[d], c[d]), cmax[d] = std::max<std::uint64_t>(cmax[d], c[d]);
  }
  rep.dim = dim == 3 ? 3 : 2;
  rep.distinct = seen.size();
  rep.max_n = rep.distinct / 2;
  if (rep.distinct > 0) {
    std::uint64_t side = 0;
    for (int d = 0; d < rep.dim; ++d) {
      rep.lo[d] = double(cmin[d]);
      rep.hi[d] = double(cmax[d]);
      side = std::max(side, cmax[d] - cmin[d]);
    }
    rep.extent = static_cast<double>(side) / kDomain;
  }
  rep.sha256 = sha256_hex(text);
  rep.bytes = text.size();
  return rep;
}

int csv_columns(const std::string& path) {
  std::ifstream f(path);
  if (!f) throw DatasetError("cannot read " + path);
  std::string line;
  while (std::getline(f, line)) {
    const auto v = fields(line);
    double x;
    if (v.empty() || v[0][0] == '#' || !parse_number(v[0], x)) continue;
    return static_cast<int>(v.size());
  }
  throw DatasetError(path + " has no data lines");
}

std::string csv_dim_error(const std::string& path, int dim) {
  const int cols = csv_columns(path);
  if (cols != 2 && cols != 3)
    return "the data set has " + std::to_string(cols) + " columns; a point file has 2 (x, y) or 3 (x, y, z)";
  if (cols != dim)
    return "the data set is " + std::to_string(cols) + "D; run it as " + std::to_string(cols) +
           "D (a 3D file is never projected onto 2D, and a 2D file is not lifted)";
  return "";
}

namespace fs = std::filesystem;

namespace {

// describe_stored, remembered until the file's size or time changes.
DatasetReport describe_cached(const fs::path& path) {
  struct Entry {
    std::uintmax_t size;
    fs::file_time_type time;
    DatasetReport report;
  };
  static std::mutex mu;
  static std::map<std::string, Entry> cache;
  std::error_code ec;
  const auto size = fs::file_size(path, ec);
  const auto time = fs::last_write_time(path, ec);
  {
    std::lock_guard<std::mutex> lock(mu);
    auto it = cache.find(path.string());
    if (it != cache.end() && it->second.size == size && it->second.time == time) return it->second.report;
  }
  DatasetReport r = describe_stored(path.string());
  std::lock_guard<std::mutex> lock(mu);
  cache[path.string()] = {size, time, r};
  return r;
}

// By name, then by path, so the order does not depend on the directory iteration.
void sort_by_name(std::vector<DatasetInfo>& v) {
  std::sort(v.begin(), v.end(), [](const DatasetInfo& a, const DatasetInfo& b) {
    return a.name != b.name ? a.name < b.name : a.path < b.path;
  });
}

std::vector<DatasetInfo> csv_files(const fs::path& dir, const std::string& source) {
  std::vector<DatasetInfo> out;
  std::error_code ec;
  for (const auto& e : fs::directory_iterator(dir, ec)) {
    if (!e.is_regular_file() || e.path().extension() != ".csv" || e.path().filename().string()[0] == '.') continue;
    try {
      out.push_back({e.path().filename().string(), source, e.path().string(), describe_cached(e.path())});
    } catch (const DatasetError&) {  // not in the stored form: not listed
    }
  }
  sort_by_name(out);
  return out;
}

bool name_ok(const std::string& name) {
  if (name.empty() || name.size() > 64 || name[0] == '.' || name.find("..") != std::string::npos) return false;
  return std::all_of(name.begin(), name.end(),
                     [](unsigned char c) { return std::isalnum(c) || c == '_' || c == '.' || c == '-'; });
}

}  // namespace

std::vector<DatasetInfo> list_datasets(const std::string& data_dir) {
  auto all = csv_files(fs::path(data_dir) / "uploads", "upload");
  // Presets: the *.csv in the data directory and in each immediate subdirectory (the prepare scripts write
  // data/geonames/ and data/nyctaxi/), but not uploads/.
  auto presets = csv_files(data_dir, "preset");
  std::error_code ec;
  for (const auto& e : fs::directory_iterator(data_dir, ec)) {
    if (!e.is_directory() || e.path().filename() == "uploads" || e.path().filename().string()[0] == '.') continue;
    auto sub = csv_files(e.path(), "preset");
    presets.insert(presets.end(), sub.begin(), sub.end());
  }
  sort_by_name(presets);
  all.insert(all.end(), presets.begin(), presets.end());
  return all;
}

DatasetInfo find_dataset(const std::string& data_dir, const std::string& name) {
  if (name_ok(name))
    for (auto& d : list_datasets(data_dir))
      if (d.name == name) return d;
  throw DatasetError("no such data set: " + name.substr(0, 64));
}

DatasetInfo store_upload(const std::string& data_dir, const std::string& name_in, std::istream& in) {
  if (!name_ok(name_in))
    throw DatasetError("the name must be 1 to 64 letters, digits, '.', '_' or '-', and not start with a dot");
  const std::string name =
      name_in.size() > 4 && name_in.compare(name_in.size() - 4, 4, ".csv") == 0 ? name_in : name_in + ".csv";
  if (name.size() > 64)
    throw DatasetError("the name is too long: 60 characters at most before \".csv\" (64 with it)");
  for (const auto& d : list_datasets(data_dir))
    if (d.name == name) throw DatasetError("a data set called " + name + " exists already; pick another name");
  const fs::path dir = fs::path(data_dir) / "uploads";
  std::error_code ec;
  fs::create_directories(dir, ec);
  if (ec) throw DatasetError("cannot create " + dir.string());
  const fs::path tmp = dir / (".tmp-" + name + ".part"), target = dir / name;
  DatasetReport rep;
  try {
    std::ofstream out(tmp, std::ios::binary);
    if (!out) throw DatasetError("cannot write " + tmp.string());
    rep = import_csv(in, out);
    out.close();
    fs::rename(tmp, target);
  } catch (...) {
    fs::remove(tmp, ec);
    throw;
  }
  // The import's own report: repeated rows dropped, rows read and the bounding box in the file's units.
  return {name, "upload", target.string(), rep};
}

}  // namespace sqt
