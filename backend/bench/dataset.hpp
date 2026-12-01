// A point file the user brings: validation, the stored form and a description of stored files. No HTTP in here.
//
// The stored form is what scripts/prepare_*.py write and load_points_csv reads: a first line `# sqt-grid 4294967296`,
// then `x,y` (or `x,y,z`) as integer grid coordinates, one point per line, duplicates removed and the rows in a fixed
// shuffle, so a prefix of the file is a random subset of it (`--n` means what it says).

#pragma once

#include <array>
#include <cstddef>
#include <istream>
#include <ostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace sqt {

inline constexpr std::size_t kMaxUploadBytes = std::size_t{200} << 20;

struct DatasetReport {
  std::size_t lines = 0;       // data lines read (header, comments and blank lines excluded)
  std::size_t duplicates = 0;  // rows whose grid cell repeats an earlier row
  std::size_t distinct = 0;
  std::size_t max_n = 0;  // distinct / 2: a run needs n stored and n held-out points
  int dim = 2;            // 2 or 3: the number of columns, from the first data line
  std::array<double, 3> lo{},
      hi{};               // bounding box of the numbers in the file (grid units for a stored file); z is 0 in 2D
  double extent = 0;      // longest side of the stored points' box, as a fraction of the domain
  std::string sha256;     // of the stored form
  std::size_t bytes = 0;  // size of the stored form
};

struct DatasetError : std::invalid_argument {
  using std::invalid_argument::invalid_argument;
};

// Reads CSV text (comma, space or tab separated, an optional header line, 2 or 3 columns: the first data line says
// which) and writes the stored form to `out`. Throws DatasetError with a message naming the line. Uploads are always
// rescaled: a `# sqt-grid` line is a comment.
DatasetReport import_csv(std::istream& in, std::ostream& out, std::size_t min_distinct = 2000,
                         std::size_t max_bytes = kMaxUploadBytes);

// Describes a file already in the stored form, without converting it. Throws DatasetError when it cannot be read.
DatasetReport describe_stored(const std::string& path);

// The number of columns of the first data line of a CSV file (not limited to 2 or 3). Throws DatasetError when the file
// cannot be read or has no data line.
int csv_columns(const std::string& path);

// "" when the file has 2 or 3 columns and that equals `dim`; otherwise why a run of it as `dim`D is refused.
std::string csv_dim_error(const std::string& path, int dim);

std::string sha256_hex(const std::string& bytes);

struct DatasetInfo {
  std::string name;    // file name, "<something>.csv"
  std::string source;  // "upload" (data/uploads) or "preset" (data/)
  std::string path;
  DatasetReport report;
};

// data/uploads/*.csv and data/*.csv, uploads first, each sorted by name. Unreadable files are skipped. The description
// of a file is kept until the file changes (a preset can hold millions of rows).
std::vector<DatasetInfo> list_datasets(const std::string& data_dir);

// The file called `name`, which must be one of list_datasets(). Throws DatasetError("no such data set ...") otherwise.
DatasetInfo find_dataset(const std::string& data_dir, const std::string& name);

// Checks `name` ([A-Za-z0-9_.-], 1 to 64 characters, not starting with a dot, ".csv" appended when missing, not taken
// by an upload or a preset), imports `in` into data_dir/uploads/<name> and returns it, with the import's report (rows
// read, repeats dropped, the file's own lo/hi). Nothing is left behind when the import fails.
DatasetInfo store_upload(const std::string& data_dir, const std::string& name, std::istream& in);

}  // namespace sqt
