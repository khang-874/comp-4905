// The one piece of shared state. Components read it through `useStore` with
// narrow selectors; the actions here make every Quadtree-tab request.

import { create } from "zustand";
import {
  api,
  type BuildInfo,
  type Machine,
  type OpResponse,
  type SimRequest,
  type SimResponse,
  type TreeDump,
} from "@/api/client";

// The Quadtree tab builds from a slider, so the size cannot be something the picture cannot show.
export const MAX_POINTS = 10000;
export const POINTS_STEP = 500;

export type SideView = "diagram" | "list";

export interface BuildForm {
  n: number;
  dist: string;
}

// The tab shows the structure of the tree, which is the same in every variant and placement; only the memory layout
// differs, and the Memory and comparison tabs show that. So the tree is always tower32 on arena memory, seed 1.
const FIXED_BUILD = { variant: "tower32", alloc: "arena", seed: 1 };

// One operation at one point: the tab is for looking at a single operation, one at a time.
export interface OpForm {
  op: string;
  x: number;
  y: number;
  eps: number;
  range_frac: number;
}

export interface State {
  machine: Machine | null;
  machineError: string;
  build: BuildInfo | null;
  tree: TreeDump | null;
  // node id -> row in the tree columns
  nodeRow: Map<number, number>;
  trace: OpResponse | null;
  sim: SimResponse | null;
  simRequest: SimRequest;
  selectedOp: number;
  // Event shown by the step slider, relative to the selected operation; -1 = whole operation.
  step: number;
  showOpPath: boolean; // draw the selected operation's visit path in the Structure views
  pointSize: number; // diameter in pixels of the points drawn in the Structure views
  // Level shown in the Structure view; null = level 0.
  viewLevel: number | null;
  hoverRow: number;
  selectedRow: number; // -1 = none
  sideView: SideView;
  sideOpen: boolean; // the Structure view's tree panel is expanded

  status: string;
  error: string;
  building: boolean;
  running: boolean;
  buildForm: BuildForm;
  opForm: OpForm;

  // Loads the machine description, then builds the first tree.
  init(): Promise<void>;
  setBuildForm(patch: Partial<BuildForm>): void;
  setOpForm(patch: Partial<OpForm>): void;
  // Changes the cache model and re-simulates the current trace.
  setSimRequest(req: SimRequest): Promise<void>;
  buildTree(): Promise<void>;
  run(): Promise<void>;
  simulate(): Promise<void>;
  selectOp(index: number): void;
  setStep(step: number): void;
  setViewLevel(level: number | null): void;
  setPointSize(size: number): void;
  setShowOpPath(show: boolean): void;
  setHoverRow(row: number): void;
  setSelectedRow(row: number): void;
  setSideView(view: SideView): void;
  setSideOpen(open: boolean): void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function withRows(tree: TreeDump | null): Pick<State, "tree" | "nodeRow"> {
  const nodeRow = new Map<number, number>();
  tree?.id.forEach((id, row) => nodeRow.set(id, row));
  return { tree, nodeRow };
}

let started = false;

export const useStore = create<State>()((set, get) => ({
  machine: null,
  machineError: "",
  build: null,
  tree: null,
  nodeRow: new Map(),
  trace: null,
  sim: null,
  simRequest: { model: "machine" },
  selectedOp: 0,
  step: -1,
  pointSize: 5,
  showOpPath: true,
  viewLevel: null,
  hoverRow: -1,
  selectedRow: -1,
  sideView: "diagram",
  sideOpen: true,

  status: "",
  error: "",
  building: false,
  running: false,
  buildForm: { n: 5000, dist: "uniform" },
  opForm: { op: "locate", x: 0.4, y: 0.5, eps: 0.1, range_frac: 0.05 },

  async init() {
    if (started) return;
    started = true;
    try {
      const machine = await api.machine();
      set((s) => ({ machine, buildForm: { ...s.buildForm, dist: machine.distributions[0] ?? s.buildForm.dist } }));
    } catch (e) {
      set({ machineError: message(e) });
      return;
    }
    await get().buildTree();
  },

  setBuildForm: (patch) => set((s) => ({ buildForm: { ...s.buildForm, ...patch } })),
  setOpForm: (patch) => set((s) => ({ opForm: { ...s.opForm, ...patch } })),

  async setSimRequest(req) {
    set({ simRequest: req });
    try {
      await get().simulate();
    } catch (e) {
      set({ error: message(e), status: "" });
    }
  },

  async buildTree() {
    set({ error: "", status: "Building…", building: true });
    try {
      const build = await api.build({ ...get().buildForm, ...FIXED_BUILD });
      set({ build, trace: null, sim: null, selectedOp: 0, step: -1 });
      set({
        ...withRows(await api.tree()),
        status: "",
        viewLevel: null,
        hoverRow: -1,
        selectedRow: -1,
      });
      await get().run();
    } catch (e) {
      set({ error: message(e), status: "" });
    } finally {
      set({ building: false });
    }
  },

  async run() {
    set({ error: "", status: "Tracing…", running: true });
    try {
      const { op, x, y, eps, range_frac } = get().opForm;
      const trace = await api.op({ op, point: [x, y], eps, range_frac });
      const tree = trace.tree_version !== get().tree?.tree_version ? withRows(await api.tree()) : {};
      // The old simulation describes the old trace, so it goes with it.
      set({ ...tree, trace, sim: null, ...firstStep(trace, get().tree, get().nodeRow, 0, tree), selectedOp: 0 });
      await get().simulate();
      set({
        status:
          trace.ops.length < trace.requested
            ? `Trace stopped after ${trace.ops.length} of ${trace.requested} operations (event limit).`
            : "",
      });
    } catch (e) {
      set({ error: message(e), status: "" });
    } finally {
      set({ running: false });
    }
  },

  async simulate() {
    if (!get().trace) return;
    set({ sim: await api.simulate(get().simRequest) });
  },

  selectOp(index) {
    const max = (get().trace?.ops.length ?? 1) - 1;
    const { trace, tree, nodeRow } = get();
    const selectedOp = Math.min(Math.max(0, index || 0), max);
    set(firstStep(trace, tree, nodeRow, selectedOp));
  },

  // Dragging Step to a node on another skip level shows that level.
  setStep(step) {
    const { trace, tree, nodeRow, selectedOp } = get();
    const e = currentEvent({ trace, selectedOp, step });
    const row = trace && e >= 0 ? nodeRow.get(trace.events.node[e]) : undefined;
    set(row !== undefined && tree ? { step, viewLevel: tree.level[row] } : { step });
  },
  // Showing a level moves Step to the first access of the selected operation on it; a level the operation never reads
  // leaves Step where it is.
  setViewLevel(viewLevel) {
    const { trace, selectedOp } = get();
    const op = trace?.ops[selectedOp];
    if (trace && op && viewLevel !== null) {
      for (let e = op.first; e < op.first + op.count; e++) {
        if (trace.events.level[e] === viewLevel) return set({ viewLevel, step: e - op.first });
      }
    }
    set({ viewLevel });
  },
  setPointSize: (pointSize) => set({ pointSize }),
  setShowOpPath: (showOpPath) => set({ showOpPath }),
  setHoverRow: (hoverRow) => set({ hoverRow }),
  setSelectedRow: (selectedRow) => set({ selectedRow }),
  setSideView: (sideView) => set({ sideView }),
  setSideOpen: (sideOpen) => set({ sideOpen }),
}));

// A new operation opens on its first access, and the view goes to that node's skip level, so the step shown and the
// picture agree. (`fresh` holds a tree just fetched with the trace, not yet in the store.)
function firstStep(
  trace: OpResponse | null,
  stored: TreeDump | null,
  storedRows: Map<number, number>,
  selectedOp: number,
  fresh: Partial<Pick<State, "tree" | "nodeRow">> = {},
): Pick<State, "selectedOp" | "step"> & Partial<Pick<State, "viewLevel">> {
  const tree = fresh.tree ?? stored;
  const nodeRow = fresh.nodeRow ?? storedRows;
  const op = trace?.ops[selectedOp];
  if (!trace || !tree || !op || op.count === 0) return { selectedOp, step: -1 };
  const row = nodeRow.get(trace.events.node[op.first]);
  return row === undefined ? { selectedOp, step: 0 } : { selectedOp, step: 0, viewLevel: tree.level[row] };
}

// Absolute index of the stepped event, or -1.
export function currentEvent(s: Pick<State, "trace" | "selectedOp" | "step">): number {
  const op = s.trace?.ops[s.selectedOp];
  if (!op || s.step < 0 || s.step >= op.count) return -1;
  return op.first + s.step;
}

// For tests: back to the state of a freshly loaded page.
export function resetStore(): void {
  started = false;
  useStore.setState(useStore.getInitialState(), true);
}
