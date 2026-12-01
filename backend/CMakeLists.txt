cmake_minimum_required(VERSION 3.20)
project(skip_quadtree_cache LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
# Keep symbols in release builds so perf and cachegrind can attribute samples.
set(CMAKE_CXX_FLAGS_RELEASE "-O2 -g")

# Off by default so binaries and numbers are comparable across machines.
option(SQT_NATIVE "Compile with -march=native" OFF)
if(SQT_NATIVE)
  add_compile_options(-march=native)
endif()
add_compile_options(-Wall -Wextra)

add_library(sqt_core INTERFACE)
target_include_directories(sqt_core INTERFACE core/include)

add_library(sqt_sim STATIC sim/cache_sim.cpp)
target_include_directories(sqt_sim PUBLIC sim)
target_link_libraries(sqt_sim PUBLIC sqt_core)

add_library(sqt_hw STATIC hw/machine.cpp hw/perf_counters.cpp)
target_include_directories(sqt_hw PUBLIC hw)
target_link_libraries(sqt_hw PUBLIC sqt_sim)

include(FetchContent)
FetchContent_Declare(json
  URL https://github.com/nlohmann/json/releases/download/v3.11.3/json.tar.xz)
FetchContent_Declare(httplib
  GIT_REPOSITORY https://github.com/yhirose/cpp-httplib.git
  GIT_TAG v0.18.3
  GIT_SHALLOW TRUE)
set(HTTPLIB_COMPILE OFF CACHE BOOL "" FORCE)
set(HTTPLIB_REQUIRE_OPENSSL OFF CACHE BOOL "" FORCE)
set(HTTPLIB_USE_OPENSSL_IF_AVAILABLE OFF CACHE BOOL "" FORCE)
set(HTTPLIB_USE_ZLIB_IF_AVAILABLE OFF CACHE BOOL "" FORCE)
set(HTTPLIB_USE_BROTLI_IF_AVAILABLE OFF CACHE BOOL "" FORCE)
FetchContent_MakeAvailable(json httplib)

find_package(Threads REQUIRED)

# Shared by the bench CLI and the server.
add_library(sqt_experiment STATIC bench/experiment.cpp bench/kd_compare.cpp bench/pcl_octree.cpp bench/walk_profile.cpp bench/query_profile.cpp
  bench/mixed_workload.cpp bench/app_workload.cpp bench/dataset.cpp)
target_include_directories(sqt_experiment PUBLIC bench)
target_include_directories(sqt_experiment PRIVATE third_party/nanoflann)
# PCL's octree with its Eigen and Boost headers, vendored (third_party/pcl/README.md); SYSTEM keeps their warnings quiet.
target_include_directories(sqt_experiment SYSTEM PRIVATE third_party/pcl/include)
target_link_libraries(sqt_experiment PUBLIC sqt_hw nlohmann_json::nlohmann_json)

add_executable(sqt_bench bench/main.cpp)
target_link_libraries(sqt_bench PRIVATE sqt_experiment)

add_executable(sqt_server server/main.cpp)
target_link_libraries(sqt_server PRIVATE sqt_experiment httplib::httplib Threads::Threads)

enable_testing()
add_executable(sqt_tests tests/test_skip_quadtree.cpp)
target_link_libraries(sqt_tests PRIVATE sqt_core)
add_test(NAME skip_quadtree COMMAND sqt_tests)
add_executable(sqt_sim_tests tests/test_cache_sim.cpp)
target_link_libraries(sqt_sim_tests PRIVATE sqt_sim)
add_test(NAME cache_sim COMMAND sqt_sim_tests)
add_executable(sqt_layout_tests tests/test_layout.cpp)
target_include_directories(sqt_layout_tests PRIVATE bench)
target_link_libraries(sqt_layout_tests PRIVATE sqt_core)
add_test(NAME layout COMMAND sqt_layout_tests)
add_executable(sqt_tree_dump_tests tests/test_tree_dump.cpp)
target_include_directories(sqt_tree_dump_tests PRIVATE bench)
target_link_libraries(sqt_tree_dump_tests PRIVATE sqt_core nlohmann_json::nlohmann_json)
add_test(NAME tree_dump COMMAND sqt_tree_dump_tests)
add_executable(sqt_pcl_tests tests/test_pcl_octree.cpp bench/pcl_octree.cpp)
target_include_directories(sqt_pcl_tests PRIVATE bench)
target_include_directories(sqt_pcl_tests SYSTEM PRIVATE third_party/pcl/include)
target_link_libraries(sqt_pcl_tests PRIVATE sqt_core)
add_test(NAME pcl_octree COMMAND sqt_pcl_tests)
add_executable(sqt_dataset_tests tests/test_dataset.cpp)
target_link_libraries(sqt_dataset_tests PRIVATE sqt_experiment)
add_test(NAME dataset COMMAND sqt_dataset_tests)
add_executable(sqt_kd_dataset_tests tests/test_kd_dataset.cpp)
target_link_libraries(sqt_kd_dataset_tests PRIVATE sqt_experiment)
add_test(NAME kd_dataset COMMAND sqt_kd_dataset_tests)
add_executable(sqt_trace_fingerprint_tests tests/test_trace_fingerprint.cpp)
target_link_libraries(sqt_trace_fingerprint_tests PRIVATE sqt_core)
add_test(NAME trace_fingerprint
         COMMAND sqt_trace_fingerprint_tests ${CMAKE_CURRENT_SOURCE_DIR}/tests/trace_fingerprints.txt)
