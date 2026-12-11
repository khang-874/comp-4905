// The result sets the Compare variants tab draws: saved files and the sweeps run in this session.

import { create } from "zustand";
import { api, type ResultDoc } from "@/api/client";
import type { Source } from "@/features/curves/metrics";

interface ResultsState {
  sources: Source[];
  loading: boolean;
  loaded: boolean;
  load(): Promise<void>;
  // Adds a set and returns its name. With `replace` (the name of a set added before) that set's doc is replaced in place,
  // so a run that grows request by request stays one set.
  add(doc: ResultDoc, replace?: string): string;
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
  add(doc, replace) {
    if (replace && get().sources.some((s) => s.name === replace)) {
      set((st) => ({ sources: st.sources.map((s) => (s.name === replace ? { ...s, doc, shown: true } : s)) }));
      return replace;
    }
    const name = doc.file ?? unsavedName(doc.label, get().sources);
    set((st) => ({ sources: [{ name, doc, shown: true }, ...st.sources] }));
    return name;
  },
  toggle(index, shown) {
    set((st) => ({ sources: st.sources.map((s, j) => (j === index ? { ...s, shown } : s)) }));
  },
  setAll(shown) {
    set((st) => ({ sources: st.sources.map((s) => ({ ...s, shown })) }));
  },
}));

// The name of a result set that came from a Run button and has no file: its label (the name typed above the button),
// made unique among the sets already listed, since the name is the set's key.
export function unsavedName(label: string | undefined, sources: { name: string }[]): string {
  const base = label?.trim() || `sweep ${sources.length + 1}`;
  const taken = new Set(sources.map((x) => x.name));
  let name = `${base} (not saved)`;
  for (let k = 2; taken.has(name); k++) name = `${base} (${k}, not saved)`;
  return name;
}
