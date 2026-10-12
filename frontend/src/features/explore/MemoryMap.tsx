// Every cache block that holds part of the tree, in address order, as one
// cell each. Shows how the allocator laid the nodes out and which blocks the
// trace paid for.

import { useEffect, useMemo, useRef, type MouseEvent } from "react";
import { hideTip, showTip } from "@/components/CursorTooltip";
import { Legend } from "@/components/Legend";
import { Panel } from "@/components/Panel";
import { IDLE, PATH, ramp } from "@/lib/colors";
import { bytes } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import { useStore } from "@/state/store";
import { blockCounts, blockLayout, blocksInOp, gridFit } from "./memoryMap";

export function MemoryMap({ className }: { className?: string }) {
  const tree = useStore((s) => s.tree);
  const trace = useStore((s) => s.trace);
  const sim = useStore((s) => s.sim);
  const selectedOp = useStore((s) => s.selectedOp);
  const [box, { w, h }] = useElementSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);

  const blockSize = sim?.levels[0].block ?? 64;
  const layout = useMemo(() => blockLayout(tree, blockSize), [tree, blockSize]);
  const counts = useMemo(() => blockCounts(layout, trace, sim), [layout, trace, sim]);
  const inOp = useMemo(() => blocksInOp(layout, trace, sim, trace?.ops[selectedOp]), [layout, trace, sim, selectedOp]);
  const { blocks } = layout;
  const grid = useMemo(() => (w && h && blocks.length ? gridFit(w, h, blocks.length) : null), [w, h, blocks.length]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    if (!grid) {
      cv.width = cv.height = 0;
      return;
    }
    const { cell, cols, rows } = grid;
    const { accesses, misses, maxMiss } = counts;
    const ctx = cv.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr;
    cv.height = rows * cell * dpr;
    cv.style.width = `${w}px`;
    cv.style.height = `${rows * cell}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gap = cell >= 5 ? 1 : 0;
    for (let j = 0; j < blocks.length; j++) {
      ctx.fillStyle = !accesses[j]
        ? IDLE
        : misses[j]
          ? ramp(0.25 + (0.75 * Math.log1p(misses[j])) / Math.log1p(maxMiss))
          : ramp(0);
      ctx.fillRect((j % cols) * cell, Math.floor(j / cols) * cell, cell - gap, cell - gap);
    }
    ctx.strokeStyle = PATH;
    ctx.lineWidth = cell >= 5 ? 2 : 1;
    for (let j = 0; j < blocks.length; j++) {
      if (!inOp[j]) continue;
      ctx.strokeRect(
        (j % cols) * cell + 0.5,
        Math.floor(j / cols) * cell + 0.5,
        Math.max(1, cell - gap - 1),
        Math.max(1, cell - gap - 1),
      );
    }
  }, [grid, counts, inOp, blocks, w]);

  const onMove = (ev: MouseEvent<HTMLCanvasElement>) => {
    if (!grid) return;
    const r = ev.currentTarget.getBoundingClientRect();
    const j = Math.floor((ev.clientY - r.top) / grid.cell) * grid.cols + Math.floor((ev.clientX - r.left) / grid.cell);
    if (j < 0 || j >= blocks.length) return hideTip();
    const lv: number[] = [];
    for (let i = 0; i < 32; i++) if (layout.levelMask[j] & (1 << i)) lv.push(i);
    const nodes = layout.nodesIn[j];
    showTip(
      <>
        <div>
          <b>Block 0x{(blocks[j] * blockSize).toString(16)}</b>
        </div>
        <div>
          holds part of {nodes} node{nodes === 1 ? "" : "s"}, skip level{lv.length === 1 ? "" : "s"} {lv.join(", ")}
        </div>
        <div>
          {counts.accesses[j]} accesses, {counts.misses[j]} misses in this trace
        </div>
        {inOp[j] ? <div>used by the selected operation</div> : null}
      </>,
      ev.clientX,
      ev.clientY,
    );
  };

  const span = blocks.length ? (blocks[blocks.length - 1] - blocks[0] + 1) * blockSize : 0;
  return (
    <Panel
      className={className}
      title="Memory map"
      description={
        tree &&
        `${blocks.length.toLocaleString()} blocks of ${bytes(blockSize)} hold the tree, spread over ${bytes(span)} of address space. Left to right, top to bottom in address order; unused blocks between them are not drawn.`
      }
      legend={
        tree && (
          <Legend
            items={[
              { color: IDLE, label: "not touched" },
              { color: ramp(0), label: "touched, no miss" },
              { color: ramp(0.5), label: "some misses" },
              { color: ramp(1), label: `most misses (${counts.maxMiss})` },
              { color: PATH, label: "used by the selected operation" },
            ]}
          />
        )
      }
    >
      <div ref={box} className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <canvas ref={canvas} onMouseMove={onMove} onMouseLeave={hideTip} />
      </div>
    </Panel>
  );
}
