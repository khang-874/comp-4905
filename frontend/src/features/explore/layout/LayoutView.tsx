// Memory as a grid of cache lines, in address order, for one tree. Each line is a cell; the nodes inside it are drawn
// as stripes at their place in the line, coloured by skip level (the default) or by tower (so the copies of one cell
// read as a run of one colour). The lines a query reads are outlined in the order it reads them, orange where the first
// cache level missed. Nothing here becomes a React element per node or per line: it is all one canvas.

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { hideTip, showTip } from "@/components/CursorTooltip";
import { Legend } from "@/components/Legend";
import { Panel } from "@/components/Panel";
import { IDLE, INK, PATH, SURFACE, levelColor, towerColor } from "@/lib/colors";
import { bytes, servedLabel } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import type { LayoutSide } from "@/state/layoutCompare";
import { clampPan, fitScale, rowWidth } from "../memoryMap";
import { cellAt, lineGrid, queryLines, span, towerStats } from "./layoutView";

// "level" shows where each skip level lives; "tower" whether the copies of one cell sit together.
export type ColorBy = "level" | "tower";

interface View {
  grid: object; // a new tree starts from the fitted view again
  scale: number;
  panX: number;
  panY: number;
}

const WHEEL_STEP = 1.15;
// The closest zoom, in px per cache line. The fitted view starts at most at memoryMap's 32 px, which is also where a
// small tree (tower32 at a few hundred points) starts, so the zoom limit must be well above it: at 256 px an 8-byte leaf
// of the compact trees is 32 px wide.
const MAX_ZOOM = 256;
const hex = (n: number) => `0x${n.toString(16)}`;

export function LayoutView({
  side,
  title,
  colorBy,
  className,
}: {
  side: LayoutSide | undefined;
  title: string;
  colorBy: ColorBy;
  className?: string;
}) {
  const tree = side?.tree ?? null;
  const [box, { w, h }] = useElementSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const lineSize = side?.sim.levels[0].block ?? 64;
  const grid = useMemo(() => lineGrid(tree, lineSize), [tree, lineSize]);
  const stats = useMemo(() => towerStats(tree, grid), [tree, grid]);
  const op = side?.trace.ops[0];
  const query = useMemo(
    () => queryLines(grid, side?.trace ?? null, side?.sim ?? null, op),
    [grid, side?.trace, side?.sim, op],
  );
  const visitOf = useMemo(() => new Map(query.visits.map((v, i) => [v.cell, i])), [query]);
  const n = grid.lines.length;

  const W = rowWidth(n, w && h ? w / h : 2);
  const R = Math.ceil(n / W);
  const [picked, setView] = useState<View | null>(null);
  const view = picked && picked.grid === grid ? picked : null;
  const fit = fitScale(W, R, w, h);
  const scale = Math.min(Math.max(fit, view?.scale ?? fit), Math.max(fit, MAX_ZOOM));
  const panX = clampPan(view?.panX ?? 0, W * scale, w);
  const panY = clampPan(view?.panY ?? 0, R * scale, h);

  const live = useRef({ grid, n, W, R, w, h, fit, scale, panX, panY });
  useEffect(() => {
    live.current = { grid, n, W, R, w, h, fit, scale, panX, panY };
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const c = live.current;
      if (!c.n) return;
      const next = Math.min(Math.max(c.fit, c.scale * WHEEL_STEP ** (-ev.deltaY / 100)), Math.max(c.fit, MAX_ZOOM));
      if (next === c.scale) return;
      const r = el.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      const gx = (x + c.panX) / c.scale;
      const gy = (y + c.panY) / c.scale;
      setView({
        grid: c.grid,
        scale: next,
        panX: clampPan(gx * next - x, c.W * next, c.w),
        panY: clampPan(gy * next - y, c.R * next, c.h),
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [box]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    if (!w || !h || !n || !tree) {
      cv.width = cv.height = 0;
      return;
    }
    const ctx = cv.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr;
    cv.height = h * dpr;
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gap = scale >= 5 ? 1 : 0;
    const x0 = Math.max(0, Math.floor(panX / scale));
    const x1 = Math.min(W, Math.ceil((panX + w) / scale));
    const y0 = Math.max(0, Math.floor(panY / scale));
    const y1 = Math.min(R, Math.ceil((panY + h) / scale));
    const colour = (row: number) =>
      colorBy === "level" ? levelColor(tree.level[row], tree.levels) : towerColor(grid.tower[row]);
    // Whole-pixel cell edges, so small cells leave no seams.
    const edge = (c: number, pan: number) => Math.round(c * scale - pan);

    for (let cy = y0; cy < y1; cy++)
      for (let cx = x0; cx < x1; cx++) {
        const j = cy * W + cx;
        if (j >= n) continue;
        const left = edge(cx, panX);
        const top = edge(cy, panY);
        const cw = Math.max(1, edge(cx + 1, panX) - left - gap);
        const ch = Math.max(1, edge(cy + 1, panY) - top - gap);
        ctx.fillStyle = IDLE;
        ctx.fillRect(left, top, cw, ch);
        for (let i = grid.start[j]; i < grid.start[j + 1]; i++) {
          const row = grid.rows[i];
          const [a, b] = span(tree, grid, grid.lines[j], row);
          ctx.fillStyle = colour(row);
          const sx = left + Math.floor(a * cw);
          ctx.fillRect(sx, top, Math.max(1, left + Math.floor(b * cw) - sx - (cw > 6 && b < 1 ? 1 : 0)), ch);
        }
      }

    // The query: its lines in reading order, joined by a thin path, each outlined by its first outcome.
    if (query.visits.length) {
      const centre = (cell: number): [number, number] => [
        (cell % W) * scale - panX + scale / 2,
        Math.floor(cell / W) * scale - panY + scale / 2,
      ];
      ctx.strokeStyle = PATH;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.beginPath();
      let started = false;
      for (const v of query.visits) {
        if (v.cell < 0) continue;
        const [px, py] = centre(v.cell);
        if (started) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        started = true;
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = scale >= 8 ? 2 : 1;
      ctx.font = "10px sans-serif";
      ctx.textBaseline = "top";
      query.visits.forEach((v, order) => {
        if (v.cell < 0) return;
        const cx = v.cell % W;
        const cy = Math.floor(v.cell / W);
        if (cx < x0 || cx >= x1 || cy < y0 || cy >= y1) return;
        const left = edge(cx, panX);
        const top = edge(cy, panY);
        const cw = Math.max(1, edge(cx + 1, panX) - left - gap);
        const ch = Math.max(1, edge(cy + 1, panY) - top - gap);
        ctx.strokeStyle = v.served > 0 ? PATH : INK;
        ctx.strokeRect(left + 0.5, top + 0.5, Math.max(1, cw - 1), Math.max(1, ch - 1));
        if (scale >= 16) {
          const label = String(order + 1);
          const tw = ctx.measureText(label).width + 4;
          ctx.fillStyle = SURFACE;
          ctx.fillRect(left + 1, top + 1, tw, 12);
          ctx.fillStyle = v.served > 0 ? PATH : INK;
          ctx.fillText(label, left + 3, top + 2);
        }
      });
    }
  }, [w, h, n, tree, grid, query, colorBy, W, R, scale, panX, panY]);

  const onMove = (ev: MouseEvent<HTMLCanvasElement>) => {
    if (drag.current) {
      hideTip();
      const d = drag.current;
      return setView({
        grid,
        scale,
        panX: clampPan(d.panX - (ev.clientX - d.x), W * scale, w),
        panY: clampPan(d.panY - (ev.clientY - d.y), R * scale, h),
      });
    }
    const r = ev.currentTarget.getBoundingClientRect();
    const j = cellAt(n, W, scale, panX, panY, ev.clientX - r.left, ev.clientY - r.top);
    if (j < 0 || !tree || !side) return hideTip();
    const order = visitOf.get(j);
    const visit = order === undefined ? undefined : query.visits[order];
    showTip(
      <>
        <div>
          <b>
            Line {hex(grid.lines[j] * lineSize)} ({bytes(lineSize)})
          </b>
        </div>
        {Array.from(grid.rows.slice(grid.start[j], grid.start[j + 1])).map((row) => (
          <div key={row}>
            +{Math.max(0, tree.addr[row] - grid.lines[j] * lineSize)} B, {tree.size[row]} B: skip level{" "}
            {tree.level[row]},{" "}
            {tree.k[row] === 0
              ? `point (${tree.x[row].toFixed(4)}, ${tree.y[row].toFixed(4)})`
              : `cell (${tree.x[row].toFixed(4)}, ${tree.y[row].toFixed(4)}) side ${(2 ** (tree.k[row] - tree.coord_bits)).toPrecision(2)}`}
          </div>
        ))}
        {visit ? (
          <div>
            read number {order! + 1} of {query.visits.length} by the query: {servedLabel(visit.served, side.sim.levels)}
          </div>
        ) : null}
      </>,
      ev.clientX,
      ev.clientY,
    );
  };

  const sim = side?.sim;
  const nodeBytes = tree
    ? tree.node_bytes === tree.leaf_bytes
      ? `${tree.node_bytes} B`
      : `${tree.node_bytes} B (leaf ${tree.leaf_bytes} B)`
    : "";
  return (
    <Panel
      className={className}
      title={title}
      description={
        side &&
        tree && (
          <>
            {tree.id.length.toLocaleString()} nodes of {nodeBytes} in {n.toLocaleString()} lines of {bytes(lineSize)}
            {side.variant === "baseline" ? ` (${side.alloc} placement)` : ""}. A cell's copies in{" "}
            {stats.towers.toLocaleString()} towers sit in runs of {stats.meanRun.toFixed(2)} nodes on average (longest{" "}
            {stats.longestRun}); {Math.round(100 * stats.sharedLines)}% of nodes share a line with a copy of their own
            cell.
            {sim && (
              <>
                {" "}
                The query reads <b>{query.visits.length}</b> lines; {query.missed} missed {sim.levels[0].name}{" "}
                (simulator: {sim.op_misses[0]} misses in {sim.op_accesses[0]} accesses).
              </>
            )}
          </>
        )
      }
      legend={
        tree && (
          <Legend
            items={[
              ...(colorBy === "level"
                ? [
                    { color: levelColor(0, tree.levels), label: "skip level 0 (every point)" },
                    { color: levelColor(tree.levels - 1, tree.levels), label: `level ${tree.levels - 1} (top)` },
                  ]
                : [
                    { color: towerColor(0), label: "one colour per tower;" },
                    { color: towerColor(1), label: "neighbours differ" },
                  ]),
              { color: IDLE, label: "unused bytes" },
              { color: PATH, label: "line read by the query, missed" },
              { color: INK, label: "line read, hit" },
            ]}
          />
        )
      }
    >
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
          data-testid="layout-canvas"
          ref={canvas}
          className="cursor-grab active:cursor-grabbing"
          onMouseDown={(ev) => (drag.current = { x: ev.clientX, y: ev.clientY, panX, panY })}
          onMouseMove={onMove}
          onMouseUp={() => (drag.current = null)}
          onMouseLeave={() => {
            drag.current = null;
            hideTip();
          }}
          onDoubleClick={() => setView(null)}
        />
      </div>
    </Panel>
  );
}
