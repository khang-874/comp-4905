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

  fs::remove_all(dir);
  std::printf(failures ? "%d failure(s)\n" : "kd dataset tests passed\n", failures);
  return failures ? 1 : 0;
}
