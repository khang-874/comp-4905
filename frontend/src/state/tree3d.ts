// State of the 3D tree view: a small 3D tree and the path of one query, fetched from POST /api/tree3. The server keeps
// nothing for it, so this store holds the whole answer.

import { create } from "zustand";
import { api, type Tree3Dump } from "@/api/client";

export interface Tree3Form {
  n: number;
  dist: string;
  seed: number;
  variant: string; // baseline | compact32 | tower32
  op: string; // locate | nn | range
  x: number;
  y: number;
  z: number;
  level: number; // skip level whose cells are drawn
}

interface Tree3State {
  form: Tree3Form;
  data: Tree3Dump | null;
  loading: boolean;
  error: string;
  setForm(patch: Partial<Tree3Form>): void;
  load(): Promise<void>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const useTree3 = create<Tree3State>()((set, get) => ({
  form: { n: 2000, dist: "zipf", seed: 1, variant: "tower32", op: "nn", x: 0.4, y: 0.5, z: 0.6, level: 1 },
  data: null,
  loading: false,
  error: "",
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
        variant: form.variant,
        alloc: "arena",
        op: form.op,
        point: [form.x, form.y, form.z],
      });
      set({ data, form: { ...form, level: Math.min(form.level, data.levels - 1) }, loading: false });
    } catch (e) {
      set({ error: message(e), loading: false });
    }
  },
}));
