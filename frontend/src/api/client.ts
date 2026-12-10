// Typed client for the C++ backend. Mirrors docs/api.md; the rest of the
// frontend talks to the server only through this file.

export interface CacheLevel {
  name: string;
  block: number;
  size: number;
  assoc: number;
}

export interface Machine {
  host: string;
  cpu: string;
  kernel: string;
  compiler: string;
  cores: number;
  thp: string;
  caches: CacheLevel[];
  caches_detected: boolean;
  distributions: string[];
  allocators: string[];
  variants?: string[];
  operations: string[];
  max_events: number;
}

export interface RunConfig {
  dim?: number; // 2 (default) or 3; 3 only in simulated sweeps and POST /api/tree3
  n: number;
  dist: string; // "csv" when the run was on a data set of the user's
  dataset?: string; // that data set's file name (kd runs on a data set)
  dataset_sha256?: string;
  alloc: string;
  variant?: string;
  op: string;
  query_mode: string;
  queries: number;
  sim_queries: number;
  warmup_frac?: number;
  seed: number;
  eps: number;
  range_frac: number;
  tomb_dead?: number[]; // tombstone32 runs: rebuild thresholds (negative = never)
}

export interface TreeStats {
  points: number;
  levels: number;
  nodes: number;
  node_bytes: number;
  max_depth0: number;
  mean_depth0: number;
}

export interface BuildInfo extends TreeStats {
  config: RunConfig;
  build_ms: number;
  tree_version: number;
}

// One entry per node, column-oriented. Coordinates are in [0, 1).
export interface TreeDump {
  tree_version: number;
  variant: string; // baseline | compact32 | tower32
  levels: number;
  node_bytes: number; // an internal node
  leaf_bytes: number; // a leaf (the compact trees have small ones)
  coord_bits: number;
  id: number[];
  level: number[];
  k: number[]; // log2 of the cell side on the 2^coord_bits grid; 0 = leaf
  x: number[];
  y: number[];
  addr: number[]; // where this node starts
  size: number[]; // its bytes: node_bytes or leaf_bytes
  parent: number[]; // node id or -1
  down: number[]; // node id or -1
}

// POST /api/tree3: a small 3D tree and the path of one query (no session on the server). `z` is the third corner
// coordinate; every other column is as in TreeDump.
export interface Tree3Query {
  type: string; // locate | nn | range
  point: [number, number, number];
  touched: number[]; // node ids the query reads, first read first, each once
  reads: number[]; // every read, in order
  lines: number; // 64-byte lines those reads lie in
  found?: boolean;
  nearest?: [number, number, number] | null;
  reported?: number;
  box?: [number, number, number, number, number, number]; // lo x, y, z, then hi x, y, z
}

// The node columns of a tree dump, without the session's version: what POST /api/tree3 returns and what the
// structure components read.
export type TreeColumns = Omit<TreeDump, "tree_version">;

export type Tree3Dump = TreeColumns & {
  z: number[];
  variant: string;
  config: RunConfig;
  query: Tree3Query;
};

export interface OpInfo {
  type: string;
  point: [number, number];
  first: number; // index of the first event
  count: number;
  found?: boolean;
  changed?: boolean;
  reported?: number;
  box?: [number, number, number, number];
  nearest?: [number, number] | null;
}

export interface Events {
  addr: number[];
  node: number[];
  op: number[];
  size: number[];
  level: number[];
  access: number[]; // 0 read, 1 write, 2 alloc, 3 free
}

export interface OpResponse {
  ops: OpInfo[];
  requested: number;
  tree_version: number;
  tree: TreeStats;
  events: Events;
}

export interface SimResponse {
  levels: CacheLevel[];
  memory: number; // value of `served` meaning "missed every cache level"
  served: number[]; // per event; 255 = not an access
  accesses: number;
  misses: number[]; // per cache level
  op_misses: number[];
  op_accesses: number[];
  by_skip_level: { level: number; accesses: number; misses: number }[];
  by_node: { id: number[]; accesses: number[]; misses: number[] };
}

export type SimRequest = { model: "machine" } | { model: "ideal"; B: number; M: number };

export interface SimModelResult {
  name: string;
  levels: CacheLevel[];
  miss_per_op: number[];
  access_per_op: number;
}

export interface HwCounter {
  per_op: number;
  runs: number[];
  min_running: number;
}

// One row of a breakdown: accesses per operation and, per cache level, how many of them missed.
export interface BreakdownRow {
  events: number;
  misses: number[];
}

// Where one operation's misses come from (sqt_bench --mode breakdown; sweep option `breakdown`).
export interface Breakdown {
  variant: string;
  model: string;
  cache_levels: string[];
  ops: number;
  skip_levels: number;
  nodes: number;
  node_bytes: number;
  leaf_bytes?: number;
  total: BreakdownRow;
  by_skip_level: (BreakdownRow & { level: number })[];
  by_kind: { internal: BreakdownRow; leaf: BreakdownRow };
  by_bytes: (BreakdownRow & { bytes: number })[];
  distinct_nodes: number;
  distinct_blocks: number;
}

// Locate misses after batches of updates (sqt_bench --mode churn; sweep option `churn`).
export interface ChurnPoint {
  updates: number;
  fraction: number; // updates / n
  ops: number;
  relayout?: boolean; // measured right after a relayout()
  relayout_ms?: number;
  models: { name: string; levels: CacheLevel[]; miss_per_op: number[] }[];
}

export interface Churn {
  tree: TreeStats;
  points: ChurnPoint[];
}

// One measurement of the kd-tree comparison (sqt_bench --mode kd): a quadtree row and a kd-tree row per query.
export interface KdRow {
  // build | locate | nn | box | ball | update | update split | after updates; and in an `app` section: nn join | eps-neighbourhood |
  // window | heat map | moves | after moves
  group: string;
  what: string;
  structure: string; // "sqt", "kd", "pcl", "sqt rebuilt" or "sqt tombstone"
  detail: string;
  ns_per_op: number;
  queries?: number; // queries (or updates) timed; 0 for a build
  results_per_op?: number;
  "L1d-load-misses"?: number | null; // hardware counter of the timed queries, null when unreadable
  "LLC-load-misses"?: number | null;
  mismatch?: number; // of 50 sampled queries, how many disagree with the other structure
  dead_threshold?: number; // "sqt tombstone" rows: rebuild when this fraction of the leaves is dead; negative = never
  rebuilds?: number; // "sqt tombstone" update rows: rebuilds the threshold caused
  dead_leaves?: number; // "sqt tombstone" update rows: dead leaves left after the updates
  live?: number; // same: live points
  nodes?: number; // update rows: nodes stored after the updates
  side_frac?: number; // app rows: window side (fraction of the domain) found for the result-count target
  radius_frac?: number; // app rows: ball radius, same
  cells?: number; // app heat-map rows: cells per map
}

// The `app` section (sqt_bench --mode app): KdRow rows, plus how the data and the workload were set.
export interface AppCompare extends KdCompare {
  source: string; // "csv" or a distribution name
  heat_grid: number;
  window_aspect: number;
  move_radius_frac: number;
}

export interface KdCompare {
  n: number;
  kd_leaf?: number; // nanoflann leaf size; absent in older files (10)
  overlay?: boolean; // tower32 sorted arrays and update overlay were on; absent in older files (on)
  shortcut?: boolean; // tower32's whole-cell shortcut was on (true) or off; absent in older files (on)
  pcl?: boolean; // PCL's octree rows are present (files from 2026-11-24 on; absent before)
  pcl_depth?: number; // levels of the PCL octree in that run (0 when it was off)
  pinned_cpu: number;
  rows: KdRow[];
}

// A round of u erase-insert pairs and one listing box query (sqt_bench --mode mixed).
export interface MixedRow {
  structure?: string; // "tombstone32" for its rows; absent for the tower32 rows
  dead_threshold?: number; // tombstone32 rows: rebuild when this fraction of the leaves is dead; negative = never
  dead_leaves?: number; // tombstone32 rows: dead leaves at the end
  query_ns_last_tenth?: number; // tombstone32 rows: mean query time over the last tenth of the rounds
  what: string; // "box side 0.100"
  updates_per_query: number;
  rebuild_every: number; // pairs between rebuilds; 0 = never
  rounds: number;
  rebuilds: number;
  results_per_query: number;
  ns_per_round: number;
  update_ns_per_round: number;
  query_ns: number;
  rebuild_ns_per_round: number;
}

export interface Mixed {
  n: number;
  overlay?: boolean; // absent in older files (on)
  tomb_dead?: number[]; // tombstone32 rows: the thresholds run
  pinned_cpu: number;
  rows: MixedRow[];
}

export interface Run {
  config: RunConfig;
  kd?: KdCompare;
  app?: AppCompare;
  mixed?: Mixed;
  breakdown?: Breakdown;
  churn?: Churn;
  sim?: { tree: TreeStats; ops: number; warmup_ops: number; models: SimModelResult[] };
  hw?: {
    ops: number;
    repeats: number;
    ns_per_op: number;
    counters: Record<string, HwCounter | null>;
    error?: string;
  };
}

// A point file the server holds: one the user uploaded, or a preset in its data folder.
export interface DatasetInfo {
  name: string;
  source: "upload" | "preset";
  rows: number;
  distinct: number;
  duplicates: number;
  max_n: number; // the most points a run can store: half the distinct points (the other half is held out)
  extent: number; // the longer side of the data's box as a fraction of the domain
  sha256: string;
  bytes: number;
  dim: 2 | 3; // the number of columns of the file; a 3D file is run as 3D, never projected
  lo: number[]; // one number per axis
  hi: number[];
}

export interface ResultDoc {
  schema: number;
  label: string;
  created: string;
  machine: Machine;
  runs: Run[];
  file?: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  return send<T>(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// A file as the raw body. The type must not be a form type, which the server would read as form fields.
async function upload<T>(path: string, file: File): Promise<T> {
  return send<T>(path, { method: "POST", headers: { "Content-Type": "text/csv" }, body: file });
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("Cannot reach the backend. Start it with `make serve`.");
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Backend returned ${res.status} without JSON. Is it running?`);
  }
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  machine: () => call<Machine>("GET", "/api/machine"),
  build: (cfg: Partial<RunConfig>) => call<BuildInfo>("POST", "/api/build", cfg),
  tree: () => call<TreeDump>("GET", "/api/tree"),
  op: (req: Partial<RunConfig> & { count?: number; op_seed?: number; point?: [number, number] }) =>
    call<OpResponse>("POST", "/api/op", req),
  simulate: (req: SimRequest) => call<SimResponse>("POST", "/api/simulate", req),
  sweep: (req: Record<string, unknown>) => call<ResultDoc>("POST", "/api/sweep", req),
  kd: (req: Record<string, unknown>) => call<ResultDoc>("POST", "/api/kd", req),
  datasets: () => call<{ datasets: DatasetInfo[] }>("GET", "/api/datasets").then((r) => r.datasets),
  // The file is the body, sent as it is; the server checks it and answers with its summary or the first problem.
  uploadDataset: (name: string, file: File) =>
    upload<DatasetInfo>(`/api/datasets?name=${encodeURIComponent(name)}`, file),
  tree3: (req: Partial<RunConfig> & { point?: [number, number, number] }) => call<Tree3Dump>("POST", "/api/tree3", req),
  resultFiles: () => call<{ files: string[] }>("GET", "/api/results"),
  resultFile: (name: string) => call<ResultDoc>("GET", `/api/results/${encodeURIComponent(name)}`),
};
