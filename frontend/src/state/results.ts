// The result sets the Miss curves and Compare tabs draw: saved files and the sweeps run in this session.

import { create } from "zustand";
import { api, type ResultDoc } from "@/api/client";
import type { Source } from "@/features/curves/metrics";

interface ResultsState {
  sources: Source[];
  loading: boolean;
  loaded: boolean;
  load(): Promise<void>;
  add(doc: ResultDoc): void;
  toggle(index: number, shown: boolean): void;
  setAll(shown: boolean): void;
}

export const useResults = create<ResultsState>((set, get) => ({
  sources: [],
  loading: false,
  loaded: false,
  // Saved files start unticked except the newest, to keep the charts readable. Safe to call twice.
  async load() {
    if (get().loaded || get().loading) return;
    set({ loading: true });
    try {
      const { files } = await api.resultFiles();
      const docs = await Promise.all(files.reverse().map(async (name) => ({ name, doc: await api.resultFile(name) })));
      set((st) => ({
        sources: [...st.sources, ...docs.map((d, i) => ({ ...d, shown: i === 0 && st.sources.length === 0 }))],
        loaded: true,
      }));
    } catch {
      // No backend or no files yet: the tabs say so themselves.
    } finally {
      set({ loading: false });
    }
  },
  add(doc) {
    set((st) => ({
      sources: [{ name: doc.file ?? `sweep ${st.sources.length + 1} (not saved)`, doc, shown: true }, ...st.sources],
    }));
  },
  toggle(index, shown) {
    set((st) => ({ sources: st.sources.map((s, j) => (j === index ? { ...s, shown } : s)) }));
  },
  setAll(shown) {
    set((st) => ({ sources: st.sources.map((s) => ({ ...s, shown })) }));
  },
}));
