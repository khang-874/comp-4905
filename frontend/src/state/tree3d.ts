// State of the 3D tree view: a small 3D tree and the path of one query, fetched from POST /api/tree3. The server keeps
// nothing for it, so this store holds the whole answer.

import { create } from "zustand";
import { api, type Tree3Dump } from "@/api/client";

export interface Tree3Form {
  n: number;
  dist: string;
  seed: number;
  op: string; // locate | nn | range
  x: number;
  y: number;
  z: number;
  level: number; // skip level shown: its cells are drawn and its tree is listed
}

interface Tree3State {
  form: Tree3Form;
  data: Tree3Dump | null;
  version: number; // counts loads, so a list can start closed again for a new tree
  loading: boolean;
  error: string;
  // The node under the pointer and the selected node, as rows of `data`; -1 = none.
  hoverRow: number;
  selectedRow: number;
  setHoverRow(row: number): void;
  setSelectedRow(row: number): void;
  setForm(patch: Partial<Tree3Form>): void;
  load(): Promise<void>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useTree3 = create<Tree3State>()((set, get) => ({
  form: { n: 2000, dist: "zipf", seed: 1, op: "nn", x: 0.4, y: 0.5, z: 0.6, level: 1 },
  data: null,
  version: 0,
  loading: false,
  error: "",
  hoverRow: -1,
  selectedRow: -1,
  setHoverRow: (hoverRow) => set({ hoverRow }),
  setSelectedRow: (selectedRow) => set({ selectedRow }),
  setForm: (patch) => set((s) => ({ form: { ...s.form, ...patch } })),

  async load() {
    const { form } = get();
    set({ loading: true, error: "" });
    try {
      const data = await api.tree3({
        dim: 3,
        n: form.n,
        dist: form.dist,
        seed: form.seed,
        variant: "tower32", // the tree is the same in every variant; only its memory layout differs (the Memory tab shows that)
        alloc: "arena",
        op: form.op,
        point: [form.x, form.y, form.z],
      });
      set({
        data,
        version: get().version + 1,
        form: { ...form, level: Math.min(form.level, data.levels - 1) },
        loading: false,
        hoverRow: -1,
        selectedRow: -1,
      });
    } catch (e) {
      set({ error: message(e), loading: false });
    }
  },
}));
