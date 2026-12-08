// The quadtree of the shown level as a collapsible list: each node, then its
// quadrants. Hovering a line lights its cell; selecting one expands to it.

import { ChevronDown, ChevronRight } from "lucide-react";
import { memo, useEffect, useMemo, useRef } from "react";
import type { TreeColumns } from "@/api/client";
import { cn } from "@/lib/utils";
import { flattenTree, type Replay } from "./layout";
import { useSelection } from "./selection";

export const label = (t: TreeColumns & { z?: number[] }, row: number) => {
  const at = `(${[t.x[row], t.y[row], t.z?.[row]]
    .filter((v) => v !== undefined)
    .map((v) => v!.toFixed(3))
    .join(", ")})`;
  return t.k[row] === 0 ? `point ${at}` : `cell k=${t.k[row]} ${at}`;
};

export function TreePanel(props: {
  tree: TreeColumns & { z?: number[] };
  kids: Map<number, number[]>;
  replay: Replay;
  step: number;
  roots: number[];
  open: Set<number>;
  toggle: (row: number) => void;
}) {
  const { tree, kids, replay, step, roots, open, toggle } = props;
  const { selectedRow, hoverRow, setHoverRow, setSelectedRow } = useSelection();

  const lines = useMemo(
    () => flattenTree(roots, kids, open, (r) => replay.rank[r] < step),
    [roots, kids, open, replay, step],
  );

  return (
    <div className="min-h-0 flex-1 overflow-auto px-1 pb-1 text-xs" role="tree">
      {lines.map(({ row, depth, hasKids }) => (
        <Line
          key={row}
          tree={tree}
          row={row}
          depth={depth}
          hasKids={hasKids}
          isOpen={open.has(row)}
          isSelected={row === selectedRow}
          isHover={row === hoverRow}
          toggle={toggle}
          setHoverRow={setHoverRow}
          setSelectedRow={setSelectedRow}
        />
      ))}
    </div>
  );
}

// One line of the list. It is memoised so that hovering or selecting a node re-renders the two lines that change, not
// every line of a list that may hold thousands.
const Line = memo(function Line(p: {
  tree: TreeColumns & { z?: number[] };
  row: number;
  depth: number;
  hasKids: boolean;
  isOpen: boolean;
  isSelected: boolean;
  isHover: boolean;
  toggle: (row: number) => void;
  setHoverRow: (row: number) => void;
  setSelectedRow: (row: number) => void;
}) {
  const { tree, row, depth, hasKids, isOpen, isSelected, isHover } = p;
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isSelected) el.current?.scrollIntoView({ block: "nearest" });
  }, [isSelected]);
  return (
    <div
      ref={el}
      role="treeitem"
      aria-selected={isSelected}
      aria-expanded={hasKids ? isOpen : undefined}
      className={cn(
        "flex cursor-pointer items-center gap-0.5 rounded px-0.5 py-px whitespace-nowrap",
        isHover && "bg-accent",
        isSelected && "bg-accent font-semibold",
      )}
      style={{ paddingLeft: depth * 12 + 2 }}
      onMouseEnter={() => p.setHoverRow(row)}
      onMouseLeave={() => p.setHoverRow(-1)}
      onClick={() => p.setSelectedRow(isSelected ? -1 : row)}
    >
      <span
        className="flex size-4 items-center justify-center"
        onClick={(e) => (e.stopPropagation(), hasKids && p.toggle(row))}
      >
        {hasKids ? isOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" /> : null}
      </span>
      {label(tree, row)}
    </div>
  );
});
