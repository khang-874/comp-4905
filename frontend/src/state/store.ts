// The one piece of shared state. Views read it and subscribe to topics.
// controls.ts loads the data; views may only change the selection.

import type { BuildInfo, Machine, OpResponse, SimRequest, SimResponse, TreeDump } from "../api/client";

export type Topic = "tree" | "trace" | "sim" | "select";

export const state = {
  machine: null as Machine | null,
  build: null as BuildInfo | null,
  tree: null as TreeDump | null,
  // node id -> row in the tree columns
  nodeRow: new Map<number, number>(),
  trace: null as OpResponse | null,
  sim: null as SimResponse | null,
  simRequest: { model: "machine" } as SimRequest,
  selectedOp: 0,
  // Event shown by the step slider, relative to the selected operation; -1 = whole operation.
  step: -1,
};

const listeners = new Map<Topic, Set<() => void>>();

export function on(topics: Topic[], fn: () => void): void {
  for (const t of topics) {
    if (!listeners.has(t)) listeners.set(t, new Set());
    listeners.get(t)!.add(fn);
  }
}

export function emit(topic: Topic): void {
  listeners.get(topic)?.forEach((fn) => fn());
}

export function setTree(tree: TreeDump | null): void {
  state.tree = tree;
  state.nodeRow = new Map();
  tree?.id.forEach((id, row) => state.nodeRow.set(id, row));
  emit("tree");
}

// Absolute index of the stepped event, or -1.
export function currentEvent(): number {
  const op = state.trace?.ops[state.selectedOp];
  if (!op || state.step < 0 || state.step >= op.count) return -1;
  return op.first + state.step;
}
