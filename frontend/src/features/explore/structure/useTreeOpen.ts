// Which nodes of the shown level's tree are open, shared by the diagram and the
// list so switching between them keeps the state. Roots start open, the rest
// closed; the ancestors of the selected cell are forced open so it can be seen.

import { useCallback, useMemo, useState } from "react";
import type { TreeDump } from "@/api/client";
import { useStore } from "@/state/store";
import { ancestors, type Replay } from "./layout";

export function useTreeOpen(tree: TreeDump, nodeRow: Map<number, number>, replay: Replay, level: number) {
  const selectedRow = useStore((s) => s.selectedRow);
  const [flipped, setFlipped] = useState<Set<number>>(new Set());

  const roots = useMemo(() => {
    const out: number[] = [];
    for (let i = replay.start[level]; i < replay.start[level] + replay.size[level]; i++) {
      const row = replay.order[i];
      if (!nodeRow.has(tree.parent[row])) out.push(row);
    }
    return out;
  }, [tree, nodeRow, replay, level]);

  const open = useMemo(() => {
    const o = new Set<number>();
    for (const r of roots) if (!flipped.has(r)) o.add(r);
    for (const r of flipped) if (!roots.includes(r)) o.add(r);
    if (selectedRow >= 0 && tree.level[selectedRow] === level)
      for (const a of ancestors(tree, nodeRow, selectedRow)) o.add(a);
    return o;
  }, [roots, flipped, selectedRow, tree, nodeRow, level]);

  const toggle = useCallback(
    (row: number) =>
      setFlipped((f) => {
        const n = new Set(f);
        if (!n.delete(row)) n.add(row);
        return n;
      }),
    [],
  );
  return { roots, open, toggle };
}
