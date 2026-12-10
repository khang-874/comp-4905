# What is measured, and how far to trust it

There are three kinds of numbers. They answer different questions and should not be mixed in one claim.

## 1. Simulated misses

The traced tree records every node field it reads or writes: address, size, node, skip level. The simulator
(`backend/sim`) replays that list through a cache model.

- **Ideal cache (B, M)**: one fully associative LRU cache of M bytes in blocks of B bytes. This is the model
  used in cache-oblivious analysis; "misses" here are the block transfers the theory counts.
- **Machine model**: the L1/L2/L3 sizes, line size and associativity read from this machine's sysfs, each
  level LRU. A miss at one level is looked up at the next.

What it includes: accesses to tree nodes only. What it leaves out: the stack, the query array, the allocator's
own metadata, instruction fetches, hardware prefetching, other processes, and the chunk-table read that turns a slot
index into an address in the pool-based variants (`compact` and later; `Pool::at` is not traced). The hardware
counters include that read. The table is small and read on almost every step, so it should add few misses, but this has
not been measured, and it is one more possible part of the gap in section 2.

An access that spans two blocks is one access, and every block that misses counts as a miss, as a block transfer
does on the hardware. (Before 2026-10-30 it counted once, with the worse outcome; results from before that
date undercount for layouts where nodes straddle blocks, such as `malloc`.) The Quadtree tab colours each
access by its worst block.

Per-operation figures from `sqt_bench` and the Compare variants tab discard the first `warmup_frac` of the operations
(default 0.2, one fifth; `--warmup-frac` in `sqt_bench`) as warm-up. They still warm the cache, they are just not
counted. A fixed fraction is a guess: to choose it, check that the misses per operation have stopped falling by the
end of the warm-up, especially for large trees and large caches. The Quadtree tab does not discard any: its cache
starts empty, so the first operations miss more.

**Check against cachegrind.** On 2026-10-30, for point location with n = 100,000 uniform points and the arena
allocator, on the i3-1005G1 (read misses only; the simulator ran with the default warm-up of 0.2):

| | Simulator (machine model) | cachegrind |
|---|---|---|
| L1 data read misses per operation | 20.75 | 20.96 |
| Last-level data read misses per operation | 4.79 | 4.75 |

The two sides must count the same operations. The simulator drops the first 4,000 of 20,000 queries as warm-up, so
the cachegrind figure is the difference between runs of the untraced binary with 20,000 and with 4,000 queries,
divided by 16,000. The queries come from one sequential generator, so the first 4,000 are the same in both runs.
Comparing the simulator with the 0-query difference instead (all queries counted) gives a last-level figure that is
too far apart (5.71 against 4.92 with `--warmup-frac 0`): the simulator starts with an empty cache, while in
cachegrind the build has already filled it. To repeat it:

```
for q in 4000 20000; do
  valgrind --tool=cachegrind --cache-sim=yes --cachegrind-out-file=/dev/null \
    build/sqt_bench --n 100000 --alloc arena --mode hw --queries $q --repeats 1 --pin -1 --out ''
done
# subtract the "D1  misses ... rd" and "LLd misses ... rd" figures of the two runs, divide by 16000
build/sqt_bench --n 100000 --alloc arena --mode sim --sim-queries 20000 --out ''
```

`--cache-sim=yes` is needed: recent valgrind versions leave the cache simulation off by default. Only this one
configuration has been compared.

## 2. Hardware counters

`backend/hw/perf_counters.cpp` opens kernel events for the measuring thread with `perf_event_open` and counts
only while the batch of operations runs, on the untraced tree (`NullTracer`). Tree construction is excluded.
Events: cycles, instructions, L1d loads, L1d load misses, last-level-cache load misses, dTLB load misses. They
are the kernel's generic events, so the same list works on Intel and AMD, but what each maps to is decided by
the kernel for each CPU.

- Each configuration is repeated (`--repeats`, default 5) on a freshly built tree and the median is kept; the
  result file also keeps every repeat.
- `sqt_bench` pins itself to one core (`--pin`, default 0). Sweeps started from the website are not pinned.
- `min_running` in the result file is the smallest fraction of time an event was actually counting. Below 1
  the kernel was multiplexing events and the value is an extrapolation.
- If the kernel refuses an event the counter is reported as `null` ("n/a"), not zero. Counting user-space
  events for your own process needs `kernel.perf_event_paranoid` at 2 or lower.

**These do not equal the simulated misses.** On the same configuration as the table above, the measured L1d
load misses were about 40 per operation against 21 simulated, while measured last-level misses (about 8) were
closer to the simulated 4.8. The counter sees everything the thread does and counts what the hardware decides
to count, including effects the simulator leaves out. The gap is 1.3 to 2.0 times at 100,000 points and 1.7 to 2.4 at 1,000,000 on four layouts and three point sets (`docs/findings.md`, "Step 5, hardware"); its cause is still not found. Use
hardware counters to compare variants with each other on one machine, and the simulator to reason about
block transfers.

**Huge pages.** With transparent huge pages set to `always`, a large single allocation is backed by 2 MiB
pages and its TLB misses nearly vanish, which made the `scatter` allocator look faster at one million points
than at one hundred thousand. Arena and scatter chunks therefore opt out with `madvise(MADV_NOHUGEPAGE)`. The
`malloc` allocator is left to the system. The machine's setting is recorded as `thp` in every result file.

## 3. Time

`ns_per_op` is wall-clock time for the batch divided by the number of operations, median over repeats. It is
the only number that reflects everything, and the noisiest. Close other programs, use `sqt_bench` rather than
the website for anything that will be reported, and compare like with like (same machine, same build).

## Not implemented yet: per-access hardware samples

`perf mem` samples individual loads with the data address and the cache level that served them, which would
give a real-hardware counterpart of the Address over time view. The CPU supports it (`mem-loads` is listed
under `/sys/bus/event_source/devices/cpu/events`), but `perf` is not installed and no importer has been
written. To prepare:

```
sudo pacman -S perf libpfm
sudo sysctl kernel.perf_event_paranoid=1     # perf mem needs 1 or lower for complete data
```

The importer would run `perf mem record` on `sqt_bench`, read `perf script`, and join sample addresses to
nodes; `sqt_bench` would need an option to dump node addresses.

## Comparing machines

Result files carry the host, CPU, cache hierarchy, kernel, compiler and huge-page mode. The simulated
ideal-cache numbers depend only on the code and the seed, so they should be identical across machines given
the same allocator behaviour (`arena` and `scatter` are deterministic; `malloc` depends on the C library).
The machine-model and hardware numbers are expected to differ. The machine model also differs between two runs on
one machine: its L2 takes set bits above the 4 KB page offset, and the arena's address changes with ASLR, so the
simulated L2 misses move by up to a few percent from run to run (`setarch -R` makes them repeat; findings, "Docker
image: same simulated misses; the machine model's noise is ASLR"). `scripts/docker_check.sh` therefore compares only
the ideal-cache models.
