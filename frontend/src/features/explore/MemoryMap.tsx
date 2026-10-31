// Every cache block that holds part of the tree, in address order, as a heat map you can zoom. The blocks sit on a
// fixed grid (see memoryMap.ts), so zooming only scales the picture. Zoomed out, squares of blocks share a cell and
// its colour is their total misses; zoomed in, the squares split until each block has its own cell. Shows how the
// allocator laid the nodes out and which blocks the trace paid for.

import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { hideTip, showTip } from "@/components/CursorTooltip";
import { Legend } from "@/components/Legend";
import { Panel } from "@/components/Panel";
import { IDLE, PATH, ramp } from "@/lib/colors";
import { bytes } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import { useStore } from "@/state/store";
import {
  MAX_SCALE,
  blockCounts,
  blockLayout,
  blocksInOp,
  clampPan,
  fitScale,
  mergeTileFlags,
  mergeTiles,
  rowWidth,
  tileAt,
  tileGeometry,
  type BlockLayout,
} from "./memoryMap";

const WHEEL_STEP = 1.15; // zoom factor per 100 px of wheel movement

// Light blue (touched, no miss) to dark (most misses); log scale so a few hot cells do not wash out the rest.
function cellColor(accesses: number, misses: number, maxMiss: number): string {
  if (!accesses) return IDLE;
  if (!misses) return ramp(0);
  return ramp(0.25 + (0.75 * Math.log1p(misses)) / Math.log1p(maxMiss));
}

interface View {
  layout: BlockLayout; // a new tree starts from the fitted view again
  scale: number; // px per block
  panX: number; // px of the grid scrolled off the left and top edges
  panY: number;
}

export function MemoryMap({ className }: { className?: string }) {
  const tree = useStore((s) => s.tree);
  const trace = useStore((s) => s.trace);
  const sim = useStore((s) => s.sim);
  const selectedOp = useStore((s) => s.selectedOp);
  const [box, { w, h }] = useElementSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const blockSize = sim?.levels[0].block ?? 64;
  const layout = useMemo(() => blockLayout(tree, blockSize), [tree, blockSize]);
  const counts = useMemo(() => blockCounts(layout, trace, sim), [layout, trace, sim]);
  const inOp = useMemo(() => blocksInOp(layout, trace, sim, trace?.ops[selectedOp]), [layout, trace, sim, selectedOp]);
  const { blocks } = layout;
  const n = blocks.length;

  // The grid is W blocks wide and R rows tall; W only changes with the tree or a big resize of the panel.
  const W = rowWidth(n, w && h ? w / h : 2);
  const R = Math.ceil(n / W);
  const [picked, setView] = useState<View | null>(null);
  const view = picked && picked.layout === layout ? picked : null;
  const fit = fitScale(W, R, w, h);
  const scale = Math.min(Math.max(fit, view?.scale ?? fit), Math.max(fit, MAX_SCALE));
  const geo = tileGeometry(n, W, scale);
  const panX = clampPan(view?.panX ?? 0, W * scale, w);
  const panY = clampPan(view?.panY ?? 0, R * scale, h);
  const merged = useMemo(() => mergeTiles(counts, W, geo.t), [counts, W, geo.t]);
  const mergedOp = useMemo(() => mergeTileFlags(inOp, W, geo.t), [inOp, W, geo.t]);

  // The wheel listener is native because React's wheel events cannot prevent the page from scrolling.
  const live = useRef({ layout, n, W, R, w, h, fit, scale, panX, panY });
  useEffect(() => {
    live.current = { layout, n, W, R, w, h, fit, scale, panX, panY };
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const c = live.current;
      if (!c.n) return;
      const next = Math.min(Math.max(c.fit, c.scale * WHEEL_STEP ** (-ev.deltaY / 100)), Math.max(c.fit, MAX_SCALE));
      if (next === c.scale) return;
      // Keep the point of the grid under the pointer under the pointer.
      const r = el.getBoundingClientRect();
      const x = ev.clientX - r.left;
      const y = ev.clientY - r.top;
      const gx = (x + c.panX) / c.scale;
      const gy = (y + c.panY) / c.scale;
      setView({
        layout: c.layout,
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
    if (!w || !h || !n) {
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
    const { cell, cw, ch } = geo;
    const gap = cell >= 5 ? 1 : 0;
    // Whole-pixel edges, so small cells leave no seams.
    const rect = (cx: number, cy: number, inset: number): [number, number, number, number] => {
      const left = Math.round(cx * cell - panX);
      const top = Math.round(cy * cell - panY);
      return [
        left + inset,
        top + inset,
        Math.max(1, Math.round((cx + 1) * cell - panX) - left - gap - 2 * inset),
        Math.max(1, Math.round((cy + 1) * cell - panY) - top - gap - 2 * inset),
      ];
    };
    // Only the tiles on screen.
    const x0 = Math.max(0, Math.floor(panX / cell));
    const x1 = Math.min(cw, Math.ceil((panX + w) / cell));
    const y0 = Math.max(0, Math.floor(panY / cell));
    const y1 = Math.min(ch, Math.ceil((panY + h) / cell));
    for (let cy = y0; cy < y1; cy++)
      for (let cx = x0; cx < x1; cx++) {
        const i = cy * cw + cx;
        if (!merged.blocks[i]) continue;
        ctx.fillStyle = cellColor(merged.accesses[i], merged.misses[i], merged.maxMiss);
        ctx.fillRect(...rect(cx, cy, 0));
      }
    if (cell < 3) return; // too small for an outline to show; the colour is all there is
    ctx.strokeStyle = PATH;
    ctx.lineWidth = cell >= 8 ? 2 : 1;
    for (let cy = y0; cy < y1; cy++)
      for (let cx = x0; cx < x1; cx++) {
        const i = cy * cw + cx;
        if (!merged.blocks[i] || !mergedOp[i]) continue;
        const [x, y, rw, rh] = rect(cx, cy, 0);
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));
      }
  }, [w, h, n, geo, panX, panY, merged, mergedOp]);

  const hex = (block: number) => `0x${(blocks[block] * blockSize).toString(16)}`;

  const onMove = (ev: MouseEvent<HTMLCanvasElement>) => {
    if (drag.current) {
      hideTip();
      const d = drag.current;
      return setView({
        layout,
        scale,
        panX: clampPan(d.panX - (ev.clientX - d.x), W * scale, w),
        panY: clampPan(d.panY - (ev.clientY - d.y), R * scale, h),
      });
    }
    const r = ev.currentTarget.getBoundingClientRect();
    const i = tileAt(geo, panX, panY, ev.clientX - r.left, ev.clientY - r.top);
    if (i < 0 || !merged.blocks[i]) return hideTip();
    const { t, cw } = geo;
    const cx = i % cw;
    const cy = Math.floor(i / cw);
    const first = cy * t * W + cx * t; // the tile's top-left block
    const lv: number[] = [];
    for (let row = cy * t; row < Math.min(R, (cy + 1) * t); row++)
      for (let col = cx * t; col < Math.min(W, (cx + 1) * t); col++) {
        const j = row * W + col;
        if (j >= n) continue;
        for (let b = 0; b < 32; b++) if (layout.levelMask[j] & (1 << b) && !lv.includes(b)) lv.push(b);
      }
    lv.sort((a, b) => a - b);
    const nodes = layout.nodesIn[first];
    showTip(
      <>
        <div>
          <b>
            {t === 1
              ? `Block ${hex(first)}`
              : `${merged.blocks[i].toLocaleString()} blocks in a ${t} × ${t} square from ${hex(first)}`}
          </b>
        </div>
        {t === 1 ? (
          <div>
            holds part of {nodes} node{nodes === 1 ? "" : "s"}, skip level{lv.length === 1 ? "" : "s"} {lv.join(", ")}
          </div>
        ) : (
          <div>
            {merged.touched[i]} of {merged.blocks[i]} touched; skip levels {lv.join(", ")}
          </div>
        )}
        <div>
          {merged.accesses[i]} accesses, {merged.misses[i]} misses in this trace
        </div>
        {mergedOp[i] ? <div>used by the selected operation</div> : null}
      </>,
      ev.clientX,
      ev.clientY,
    );
  };

  const span = n ? (blocks[n - 1] - blocks[0] + 1) * blockSize : 0;
  return (
    <Panel
      className={className}
      title="Memory map"
      description={
        tree &&
        `${n.toLocaleString()} blocks of ${bytes(blockSize)} hold the tree, spread over ${bytes(span)} of address space. In address order, ${W.toLocaleString()} blocks per row; unused blocks between them are not drawn.`
      }
      legend={
        tree && (
          <Legend
            items={[
              { color: IDLE, label: "not touched" },
              { color: ramp(0), label: "touched, no miss" },
              { color: ramp(0.5), label: "some misses" },
              { color: ramp(1), label: `most misses (${merged.maxMiss.toLocaleString()} in one cell)` },
              { color: PATH, label: "used by the selected operation" },
            ]}
          />
        )
      }
    >
      {tree && n > 0 && (
        <p className="px-2.5 pb-1 text-xs text-muted-foreground">
          {geo.t === 1 ? "One cell per block" : `One cell = ${geo.t} × ${geo.t} blocks, colour = their total misses`}.
          Scroll to zoom, drag to pan, double-click to fit.
        </p>
      )}
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas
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
