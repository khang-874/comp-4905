// State of the tower-layout view: the same tree (same points, seed and query) built as two variants, each with its
// node dump, the trace of one query and the simulation of it. The server holds one tree at a time, so the two are
// loaded one after the other and kept here; afterwards the Quadtree tab's own tree is built again, because the
// server's session now holds the last variant loaded.

import { create } from "zustand";
import { api, type BuildInfo, type OpResponse, type SimResponse, type TreeDump } from "@/api/client";
import { useStore } from "./store";

// The picture is one cell per cache line: past about a thousand points there are too many to tell apart.
export const MAX_POINTS = 1000;

export interface LayoutSide {
  variant: string;
  alloc: string;
  build: BuildInfo;
  tree: TreeDump;
  trace: OpResponse;
  sim: SimResponse;
}

export interface LayoutForm {
  n: number;
  dist: string;
  seed: number;
  op: string; // locate | nn | range
  x: number;
  y: number;
  baselineAlloc: string;
  variant: string; // the layout shown next to the baseline
}

interface LayoutState {
  form: LayoutForm;
  sides: LayoutSide[]; // [baseline, variant]
  loading: boolean;
  error: string;
  setForm(patch: Partial<LayoutForm>): void;
  load(): Promise<void>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useLayout = create<LayoutState>()((set, get) => ({
  form: {
    n: 200,
    dist: "uniform",
    seed: 1,
    op: "locate",
    x: 0.31,
    y: 0.62,
    baselineAlloc: "arena",
    variant: "tower32",
  },
  sides: [],
  loading: false,
  error: "",
  setForm: (patch) => set((s) => ({ form: { ...s.form, ...patch } })),

  async load() {
    const form = { ...get().form, n: Math.min(Math.max(10, get().form.n), MAX_POINTS) };
    const main = useStore.getState();
    set({ loading: true, error: "" });
    try {
      const sides: LayoutSide[] = [];
      for (const [variant, alloc] of [
        ["baseline", form.baselineAlloc],
        [form.variant, "arena"],
      ]) {
        const build = await api.build({ n: form.n, dist: form.dist, seed: form.seed, variant, alloc });
        const tree = await api.tree();
        const trace = await api.op({
          op: form.op,
          point: [form.x, form.y],
          eps: main.opForm.eps,
          range_frac: main.opForm.range_frac,
        });
        const sim = await api.simulate({ model: "machine" });
        sides.push({ variant, alloc, build, tree, trace, sim });
      }
      set({ sides });
    } catch (e) {
      set({ error: message(e) });
    } finally {
      set({ loading: false });
      // The server's session is now the last variant loaded here; put the Quadtree tab's tree back.
      if (main.build) void useStore.getState().buildTree();
    }
  },
}));
