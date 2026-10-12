// The quadtree of the shown level drawn as nodes joined by lines, root on top.
// Only open nodes show their quadrants. Clicking a node selects it (its cell
// lights up on the canvas) and opens or closes it.

import { useEffect, useMemo, useRef } from "react";
import type { TreeDump } from "@/api/client";
import { GRID, INK_2, PATH, SURFACE } from "@/lib/colors";
import { useStore } from "@/state/store";
import type { Replay } from "./layout";
import { layoutTree } from "./treeLayout";

const DX = 30;
const DY = 46;
const R = 9;
const PAD = 16;

export function TreeDiagram(props: {
  tree: TreeDump;
  kids: Map<number, number[]>;
  replay: Replay;
  step: number;
  roots: number[];
  open: Set<number>;
  toggle: (row: number) => void;
  hot: Map<number, string> | null;
}) {
  const { tree, kids, replay, step, roots, open, toggle, hot } = props;
  const selectedRow = useStore((s) => s.selectedRow);
  const hoverRow = useStore((s) => s.hoverRow);
  const setHoverRow = useStore((s) => s.setHoverRow);
  const setSelectedRow = useStore((s) => s.setSelectedRow);
  const selectedEl = useRef<SVGGElement>(null);

  const layout = useMemo(
    () => layoutTree(roots, kids, open, (r) => replay.rank[r] < step),
    [roots, kids, open, replay, step],
  );
  useEffect(() => {
    selectedEl.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedRow, layout]);

  const pos = new Map(layout.nodes.map((n) => [n.row, n]));
  const px = (x: number) => PAD + x * DX;
  const py = (y: number) => PAD + y * DY;
  const width = PAD * 2 + Math.max(layout.width - 1, 0) * DX;
  const height = PAD * 2 + Math.max(layout.height - 1, 0) * DY;

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <svg width={width} height={height} role="tree" aria-label="Quadtree of the shown level">
        {layout.nodes.map((n) => {
          const p = pos.get(n.parent);
          return p ? (
            <line
              key={`e${n.row}`}
              x1={px(p.x)}
              y1={py(p.y)}
              x2={px(n.x)}
              y2={py(n.y)}
              stroke={GRID}
              strokeWidth={1.5}
            />
          ) : null;
        })}
        {layout.nodes.map((n) => {
          const leaf = tree.k[n.row] === 0;
          const colour = hot?.get(n.row) ?? INK_2;
          const marked = n.row === selectedRow || n.row === hoverRow;
          return (
            <g
              key={n.row}
              ref={n.row === selectedRow ? selectedEl : undefined}
              role="treeitem"
              aria-selected={n.row === selectedRow}
              aria-expanded={n.hasKids ? n.open : undefined}
              className="cursor-pointer"
              onMouseEnter={() => setHoverRow(n.row)}
              onMouseLeave={() => setHoverRow(-1)}
              onClick={() => {
                setSelectedRow(n.row);
                if (n.hasKids) toggle(n.row);
              }}
            >
              <circle
                cx={px(n.x)}
                cy={py(n.y)}
                r={leaf ? R / 2 : R}
                fill={leaf ? colour : SURFACE}
                stroke={marked ? PATH : colour}
                strokeWidth={marked ? 3 : 1.5}
              />
              {n.hasKids && !n.open && (
                <text x={px(n.x)} y={py(n.y) + 3.5} textAnchor="middle" fontSize={11} fill={INK_2}>
                  +
                </text>
              )}
              <title>{leaf ? "point" : `cell k=${tree.k[n.row]}`}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
