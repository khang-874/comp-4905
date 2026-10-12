// The quadtree of the shown level as a collapsible list: each node, then its
// quadrants. Hovering a line lights its cell; selecting one expands to it.

import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import type { TreeDump } from "@/api/client";
import { cn } from "@/lib/utils";
import { useStore } from "@/state/store";
import { flattenTree, type Replay } from "./layout";

export const label = (t: TreeDump, row: number) => {
  const at = `(${t.x[row].toFixed(3)}, ${t.y[row].toFixed(3)})`;
  return t.k[row] === 0 ? `point ${at}` : `cell k=${t.k[row]} ${at}`;
};

export function TreePanel(props: {
  tree: TreeDump;
  kids: Map<number, number[]>;
  replay: Replay;
  step: number;
  roots: number[];
  open: Set<number>;
  toggle: (row: number) => void;
}) {
  const { tree, kids, replay, step, roots, open, toggle } = props;
  const selectedRow = useStore((s) => s.selectedRow);
  const hoverRow = useStore((s) => s.hoverRow);
  const setHoverRow = useStore((s) => s.setHoverRow);
  const setSelectedRow = useStore((s) => s.setSelectedRow);
  const selectedEl = useRef<HTMLDivElement>(null);

  const lines = useMemo(
    () => flattenTree(roots, kids, open, (r) => replay.rank[r] < step),
    [roots, kids, open, replay, step],
  );
  useEffect(() => {
    selectedEl.current?.scrollIntoView({ block: "nearest" });
  }, [selectedRow, lines]);

  return (
    <div className="min-h-0 flex-1 overflow-auto px-1 pb-1 text-xs" role="tree">
      {lines.map(({ row, depth, hasKids }) => (
        <div
          key={row}
          ref={row === selectedRow ? selectedEl : undefined}
          role="treeitem"
          aria-selected={row === selectedRow}
          aria-expanded={hasKids ? open.has(row) : undefined}
          className={cn(
            "flex cursor-pointer items-center gap-0.5 rounded px-0.5 py-px whitespace-nowrap",
            row === hoverRow && "bg-accent",
            row === selectedRow && "bg-accent font-semibold",
          )}
          style={{ paddingLeft: depth * 12 + 2 }}
          onMouseEnter={() => setHoverRow(row)}
          onMouseLeave={() => setHoverRow(-1)}
          onClick={() => setSelectedRow(row === selectedRow ? -1 : row)}
        >
          <span
            className="flex size-4 items-center justify-center"
            onClick={(e) => (e.stopPropagation(), hasKids && toggle(row))}
          >
            {hasKids ? open.has(row) ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" /> : null}
          </span>
          {label(tree, row)}
        </div>
      ))}
    </div>
  );
}
