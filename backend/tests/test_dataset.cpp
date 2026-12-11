// Validation and the stored form of user data sets (bench/dataset.cpp).

#include <unistd.h>

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <string>

#include "dataset.hpp"

using namespace sqt;

static int failures = 0;
#define CHECK(cond)                                               \
  do {                                                            \
    if (!(cond)) {                                                \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      ++failures;                                                 \
    }                                                             \
  } while (0)

struct Imported {
  DatasetReport report;
  std::string stored;
};

static Imported import(const std::string& text, std::size_t min = 5, std::size_t cap = kMaxUploadBytes) {
  std::istringstream in(text);
  std::ostringstream out;
  Imported r;
  r.report = import_csv(in, out, min, cap);
  r.stored = out.str();
  return r;
}

// The message of the DatasetError that `text` raises, or "" when it imports.
static std::string error_of(const std::string& text, std::size_t min = 5, std::size_t cap = kMaxUploadBytes) {
  try {
    import(text, min, cap);
  } catch (const DatasetError& e) {
    return e.what();
  }
  return "";
}

static bool has(const std::string& s, const std::string& part) { return s.find(part) != std::string::npos; }

static std::string rows(int n, const char* sep = ",", const char* eol = "\n") {
  std::string s;
  for (int i = 0; i < n; ++i) s += std::to_string(i * 3 % 17) + sep + std::to_string(i * 7 % 23 + i) + eol;
  return s;
}

static std::string rows3(int n, const char* sep = ",") {
  std::string s;
  for (int i = 0; i < n; ++i)
    s += std::to_string(i * 3 % 17) + sep + std::to_string(i * 7 % 23 + i) + sep + std::to_string(i * 5 % 11 + 2 * i) +
         "\n";
  return s;
}

int main() {
  {  // 3D: three columns are detected, kept in the stored form, scaled by one factor for the three axes
    auto r = import(rows3(10));
    CHECK(r.report.dim == 3 && r.report.distinct == 10 && r.report.max_n == 5);
    CHECK(r.stored.rfind("# sqt-grid 4294967296\n", 0) == 0);
    std::istringstream in(r.stored);
    std::string line;
    std::getline(in, line);
    int count = 0;
    while (std::getline(in, line)) {
      unsigned long long x, y, z;
      CHECK(std::sscanf(line.c_str(), "%llu,%llu,%llu", &x, &y, &z) == 3);
      ++count;
    }
    CHECK(count == 10);
    CHECK(import(rows(10)).report.dim == 2);
    CHECK(import("x,y,z\n" + rows3(10, "\t")).report.dim == 3);  // a header, tabs
    CHECK(import(rows3(10)).report.distinct == import(rows3(10, " ")).report.distinct);
    // a duplicate point is the same in all three coordinates
    CHECK(import("1,2,3\n1,2,3\n1,2,4\n" + rows3(10)).report.duplicates >= 1);
    CHECK(import("1,2,3\n1,2,4\n1,3,3\n" + rows3(10)).report.distinct >= 10);
    // all points in a plane (z constant): still 3D, the extent is the longest side
    std::string flat;
    for (int i = 0; i < 20; ++i) flat += std::to_string(i) + "," + std::to_string(i * 2 % 7) + ",5\n";
    CHECK(import(flat).report.dim == 3);
    CHECK(has(error_of("1,2,3\n1,2,3\n1,2,3\n"), "same"));
  }
  CHECK(sha256_hex("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  CHECK(sha256_hex("") == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

  {  // a header line, ten rows
    auto r = import("x,y\n" + rows(10));
    CHECK(r.report.distinct == 10);
    CHECK(r.report.max_n == 5);
    CHECK(r.report.lines == 10);
    CHECK(r.stored.rfind("# sqt-grid 4294967296\n", 0) == 0);
    CHECK(r.report.sha256 == sha256_hex(r.stored));
    CHECK(r.report.bytes == r.stored.size());
  }
  {  // line endings, BOM, blank lines and separators
    CHECK(import(rows(10, ",", "\r\n")).report.distinct == 10);
    CHECK(import("\xEF\xBB\xBF" + rows(10)).report.distinct == 10);
    CHECK(import("\n\n" + rows(10) + "\n\n").report.distinct == 10);
    CHECK(import(rows(10, "\t")).report.distinct == 10);
    CHECK(import(rows(10, " ")).report.distinct == 10);
    CHECK(import(rows(10, " , ")).report.distinct == 10);
  }
  CHECK(error_of("1e1,2.5e0\n" + rows(10)).empty());  // scientific notation
  CHECK(has(error_of("1,2\n3,4\nnan,1\n" + rows(10)), "line 3"));
  CHECK(has(error_of("1,2\n3,4\ninf,1\n" + rows(10)), "line 3"));
  // the first data line fixes the dimension; a line with another column count is named
  CHECK(has(error_of("1,2\n3,4\n5,6,7\n" + rows(10)), "line 3"));
  CHECK(has(error_of("1,2\n3,4,5\n" + rows(10)), "line 2"));
  CHECK(has(error_of("1,2,3\n4,5,6\n" + rows(10)), "line 3"));  // the 2-column rows after 3-column ones
  CHECK(has(error_of("1,2,3,4\n5,6,7,8\n"), "4 columns"));
  CHECK(has(error_of("1\n2\n3\n"), "column"));                   // one column
  CHECK(has(error_of("1,2\n3,4\n5,x\n" + rows(10)), "line 3"));  // text after the header
  CHECK(error_of("x,y\n" + rows(10)).empty());                   // a non-numeric first line is the header
  CHECK(has(error_of(rows(4)), "distinct"));                     // min_distinct is 5 here
  CHECK(has(error_of(""), "empty") || has(error_of(""), "distinct"));
  CHECK(has(error_of(rows(10), 5, 20), "200 MB"));  // over the size cap

  {  // duplicates
    auto r = import(rows(10) + rows(2));
    CHECK(r.report.duplicates == 2);
    CHECK(r.report.distinct == 10);
    CHECK(r.report.lines == 12);
  }
  {  // one scale for both axes: x spans 0..10, y spans 0..5
    std::string t;
    for (int i = 0; i <= 10; ++i) t += std::to_string(i) + "," + std::to_string(i / 2) + "\n";
    auto r = import(t);
    long long max_x = 0, max_y = 0;
    std::istringstream in(r.stored);
    std::string line;
    std::getline(in, line);
    while (std::getline(in, line)) {
      long long x, y;
      std::sscanf(line.c_str(), "%lld,%lld", &x, &y);
      max_x = std::max(max_x, x);
      max_y = std::max(max_y, y);
    }
    CHECK(max_x == 4294967295LL);
    CHECK(max_y > 4294967295LL / 2 - 2 && max_y < 4294967295LL / 2 + 2);
    CHECK(r.report.extent > 0.999 && r.report.extent <= 1.0);
  }
  {  // a horizontal line imports; identical points do not
    std::string t;
    for (int i = 0; i < 10; ++i) t += std::to_string(i) + ",5\n";
    CHECK(import(t).report.distinct == 10);
    CHECK(!error_of("4,4\n4,4\n4,4\n4,4\n4,4\n4,4\n").empty());
  }
  {  // a sqt-grid line in an upload is a comment: the numbers are rescaled
    auto r = import("# sqt-grid 4294967296\n" + rows(10));
    CHECK(r.report.distinct == 10);
    CHECK(r.report.extent > 0.999);
  }
  {  // deterministic, and shuffled
    std::string t = rows(20);
    auto a = import(t), b = import(t);
    CHECK(a.stored == b.stored);
    std::istringstream in(a.stored);
    std::string line;
    std::getline(in, line);
    std::getline(in, line);
    long long first_x, first_y;
    std::sscanf(line.c_str(), "%lld,%lld", &first_x, &first_y);
    // input row 0 is (0, 0): after rescaling it is (0, 0) too; the shuffle should not leave it first.
    CHECK(!(first_x == 0 && first_y == 0));
  }
  {  // describe_stored agrees with the import
    auto r = import(rows(12));
    const std::string path = "/tmp/sqt_test_dataset_stored.csv";
    std::ofstream(path) << r.stored;
    auto d = describe_stored(path);
    CHECK(d.distinct == r.report.distinct);
    CHECK(d.max_n == r.report.max_n);
    CHECK(d.sha256 == r.report.sha256);
    CHECK(d.bytes == r.report.bytes);
    std::remove(path.c_str());
    bool threw = false;
    try {
      describe_stored("/tmp/sqt_no_such_file.csv");
    } catch (const DatasetError&) {
      threw = true;
    }
    CHECK(threw);
  }

  {  // storage, listing and lookup
    namespace fs = std::filesystem;
    const fs::path dir = fs::temp_directory_path() / ("sqt_ds_test_" + std::to_string(::getpid()));
    fs::remove_all(dir);
    fs::create_directories(dir);
    const std::string d = dir.string();
    std::string big;
    for (int i = 0; i < 3000; ++i) big += std::to_string(i) + "," + std::to_string(i * i % 1013) + "\n";
    auto store = [&](const std::string& name, const std::string& text) {
      std::istringstream in(text);
      return store_upload(d, name, in);
    };
    auto store_error = [&](const std::string& name, const std::string& text) {
      try {
        store(name, text);
      } catch (const DatasetError& e) {
        return std::string(e.what());
      }
      return std::string();
    };
    auto count_files = [&] {
      std::size_t n = 0;
      std::error_code ec;
      for (auto it = fs::recursive_directory_iterator(dir, ec); it != fs::recursive_directory_iterator(); ++it)
        if (it->is_regular_file()) ++n;
      return n;
    };

    CHECK(list_datasets(d).empty());
    auto info = store("mine", big);
    CHECK(info.name == "mine.csv" && info.source == "upload");
    CHECK(info.report.distinct == 3000 && info.report.max_n == 1500);
    CHECK(fs::exists(dir / "uploads" / "mine.csv"));
    CHECK(list_datasets(d).size() == 1);
    CHECK(find_dataset(d, "mine.csv").report.sha256 == info.report.sha256);
    CHECK(store("two.csv", big).name == "two.csv");
    CHECK(count_files() == 2);

    // names that must not write anything
    for (const char* bad : {"../x", "a/b", "", "..", ".hidden", "a b", "x\\y"}) CHECK(!store_error(bad, big).empty());
    CHECK(!store_error(std::string(65, 'a'), big).empty());
    {  // never uploaded but not findable: a 62-character stem is refused, a 60-character one can be found
      CHECK(!store_error(std::string(62, 'b'), big).empty());
      CHECK(count_files() == 2);
      const std::string stem(60, 'c');
      CHECK(store(stem, big).name.size() == 64);
      CHECK(find_dataset(d, stem + ".csv").name == stem + ".csv");
      fs::remove(dir / "uploads" / (stem + ".csv"));
    }
    {  // a leftover temporary file or a hidden .csv is not listed
      std::ofstream(dir / "uploads" / ".tmp-x.csv.part") << "junk";
      std::ofstream(dir / "uploads" / ".hidden.csv") << "junk";
      CHECK(list_datasets(d).size() == 2);
      fs::remove(dir / "uploads" / ".tmp-x.csv.part");
      fs::remove(dir / "uploads" / ".hidden.csv");
    }
    {  // the upload answers with the import's numbers: repeats dropped, the file's own box
      std::string dup = big + "0,0\n1,1\n";
      auto r = store("dups", dup).report;
      CHECK(r.lines == 3002 && r.duplicates == 2 && r.distinct == 3000);
      CHECK(r.lo[0] == 0 && r.hi[0] == 2999);
      fs::remove(dir / "uploads" / "dups.csv");
    }
    {  // column counts
      const std::string f4 = (dir / "four.txt").string(), f2 = (dir / "two.txt").string();
      std::ofstream(f4) << "1,2,3,4\n5,6,7,8\n";
      std::ofstream(f2) << "1,2\n3,4\n";
      CHECK(csv_columns(f4) == 4);
      CHECK(!csv_dim_error(f4, 2).empty() && !csv_dim_error(f4, 3).empty());
      CHECK(csv_dim_error(f2, 2).empty() && !csv_dim_error(f2, 3).empty());
      fs::remove(f4);
      fs::remove(f2);
    }
    CHECK(!store_error("mine", big).empty());  // already there
    CHECK(count_files() == 2);
    CHECK(!fs::exists(dir / "x") && !fs::exists(dir.parent_path() / "x"));

    // a failing import leaves nothing
    CHECK(has(store_error("threeD", "1,2,3\n4,5,6\n"), "distinct"));
    CHECK(!fs::exists(dir / "uploads" / "threeD.csv"));
    CHECK(count_files() == 2);

    // a CSV placed in the data directory is a preset
    fs::copy_file(dir / "uploads" / "mine.csv", dir / "preset.csv");
    bool found_preset = false;
    for (const auto& x : list_datasets(d))
      found_preset = found_preset || (x.name == "preset.csv" && x.source == "preset");
    CHECK(found_preset);
    CHECK(find_dataset(d, "preset.csv").source == "preset");
    CHECK(!store_error("preset", big).empty());  // a preset's name is taken too

    {  // a CSV one level down is a preset too (the prepare scripts write data/geonames/, data/nyctaxi/); not uploads
      fs::create_directories(dir / "sub");
      fs::copy_file(dir / "uploads" / "mine.csv", dir / "sub" / "deep.csv");
      fs::create_directories(dir / "sub" / "deeper");
      fs::copy_file(dir / "uploads" / "mine.csv", dir / "sub" / "deeper" / "tooDeep.csv");
      auto all = list_datasets(d);
      bool deep = false, too_deep = false;
      for (const auto& x : all) {
        deep = deep || (x.name == "deep.csv" && x.source == "preset");
        too_deep = too_deep || x.name == "tooDeep.csv";
      }
      CHECK(deep && !too_deep);
      CHECK(find_dataset(d, "deep.csv").source == "preset");
      CHECK(find_dataset(d, "mine.csv").source == "upload");
      fs::remove_all(dir / "sub");
    }

    bool threw = false;
    try {
      find_dataset(d, "nope.csv");
    } catch (const DatasetError&) {
      threw = true;
    }
    CHECK(threw);
    threw = false;
    try {
      find_dataset(d, "../etc/passwd");
    } catch (const DatasetError&) {
      threw = true;
    }
    CHECK(threw);
    fs::remove_all(dir);
  }

  std::printf(failures ? "%d failure(s)\n" : "dataset tests passed\n", failures);
  return failures ? 1 : 0;
}
