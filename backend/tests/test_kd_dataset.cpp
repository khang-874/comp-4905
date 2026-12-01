// The kd comparison on a user's data set (bench/kd_compare.cpp with dist == "csv").

#include <unistd.h>

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <stdexcept>
#include <string>

#include "dataset.hpp"
#include "experiment.hpp"

using namespace sqt;

static int failures = 0;
#define CHECK(cond)                                               \
  do {                                                            \
    if (!(cond)) {                                                \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      ++failures;                                                 \
    }                                                             \
  } while (0)

int main() {
  namespace fs = std::filesystem;
  const fs::path dir = fs::temp_directory_path() / ("sqt_kd_ds_test_" + std::to_string(::getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::string text;
  for (int i = 0; i < 3000; ++i)
    text += std::to_string(i * 7 % 3001) + "," + std::to_string(i * i % 1013 + i % 17) + "\n";
  std::istringstream in(text);
  const DatasetInfo info = store_upload(dir.string(), "mine", in);

  RunConfig cfg;
  cfg.dist = "csv";
  cfg.csv = info.path;
  cfg.dataset = info.name;
  cfg.dataset_sha256 = info.report.sha256;
  cfg.n = 500;
  cfg.pcl = false;
  cfg.kd_leaf = 10;
  cfg.queries = 1000;
  cfg.query_mode = "data";
  cfg.alloc = "arena";
  cfg.variant = "tower32";

  const std::string err = validate(cfg);
  CHECK(err.empty());

  nlohmann::json result;
  bool threw = false;
  try {
    result = run_kd(cfg, -1);
  } catch (const std::exception& e) {
    threw = true;
    std::printf("run_kd threw: %s\n", e.what());
  }
  CHECK(!threw);
  CHECK(result.contains("rows") && result["rows"].is_array() && !result["rows"].empty());
  CHECK(result.value("n", 0) == 500);

  // 1600 stored and 1600 held-out points need 3200 distinct points; the file has 3000.
  cfg.n = 1600;
  threw = false;
  try {
    run_kd(cfg, -1);
  } catch (const std::invalid_argument& e) {
    threw = std::string(e.what()).find("data set") != std::string::npos;
  }
  CHECK(threw);

  const auto j = to_json(cfg);
  CHECK(j.value("dataset", "") == "mine.csv");
  CHECK(j.value("dataset_sha256", "") == info.report.sha256);
  CHECK(j.value("dist", "") == "csv");
  RunConfig gen;
  CHECK(!to_json(gen).contains("dataset"));  // generated runs are written as before

  {  // a 3D file runs as 3D, with no projection: its dimension comes from the file
    std::string t3;
    for (int i = 0; i < 3000; ++i)
      t3 += std::to_string(i * 7 % 3001) + "," + std::to_string(i * i % 1013 + i % 17) + "," +
            std::to_string(i * 13 % 997) + "\n";
    std::istringstream in3(t3);
    const DatasetInfo i3 = store_upload(dir.string(), "mine3d", in3);
    CHECK(i3.report.dim == 3);
    RunConfig c3 = cfg;
    c3.csv = i3.path;
    c3.dataset = i3.name;
    c3.dim = 3;
    c3.n = 500;
    CHECK(validate(c3).empty());
    nlohmann::json r3;
    bool ok = true;
    try {
      r3 = run_kd(c3, -1);
    } catch (const std::exception& e) {
      ok = false;
      std::printf("3D run_kd threw: %s\n", e.what());
    }
    CHECK(ok);
    CHECK(r3.value("dim", 0) == 3);
    bool box_ok = false;
    for (const auto& row : r3["rows"])
      if (row["group"] == "box" && row["structure"] == "sqt" && row.value("mismatch", 1) == 0) box_ok = true;
    CHECK(box_ok);  // the quadtree and the kd-tree agree on every checked box
    CHECK(to_json(c3).value("dim", 2) == 3);

    // a 3D file read as 2D would project it: refused
    RunConfig bad = c3;
    bad.dim = 2;
    bool refused = false;
    try {
      run_kd(bad, -1);
    } catch (const std::invalid_argument& e) {
      refused = std::string(e.what()).find("3D") != std::string::npos;
    }
    CHECK(refused);
    CHECK(!validate(bad).empty());  // every mode refuses it, not only run_kd
    RunConfig lifted = cfg;         // a 2D file with dim 3
    lifted.dim = 3;
    CHECK(!validate(lifted).empty());

    // generated 3D points, with PCL
    RunConfig g3;
    g3.dim = 3;
    g3.dist = "uniform";
    g3.n = 1000;
    g3.pcl = true;
    g3.queries = 500;
    g3.query_mode = "data";
    g3.alloc = "arena";
    g3.variant = "tower32";
    CHECK(validate(g3).empty());
    bool pcl_rows = false, pcl_ok = true;
    try {
      auto r = run_kd(g3, -1);
      for (const auto& row : r["rows"])
        if (row["structure"] == "pcl") {
          pcl_rows = true;
          if (row.contains("mismatch") && row["mismatch"] != 0) pcl_ok = false;
        }
    } catch (const std::exception& e) {
      pcl_ok = false;
      std::printf("3D generated threw: %s\n", e.what());
    }
    CHECK(pcl_rows && pcl_ok);
  }

  fs::remove_all(dir);
  std::printf(failures ? "%d failure(s)\n" : "kd dataset tests passed\n", failures);
  return failures ? 1 : 0;
}
