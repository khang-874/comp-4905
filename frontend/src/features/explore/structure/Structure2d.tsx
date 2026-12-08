// The structure of the tree, one skip level at a time as a flat quadtree. A
// build replays level by level (sparsest first); a strip of level pictures
// jumps between levels and a list shows the quadtree of the shown level.

import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { Panel } from "@/components/Panel";
import { Note } from "@/components/StatTable";
import { useElementSize } from "@/lib/useElementSize";
import { currentEvent, useStore } from "@/state/store";
import { BuildControls } from "./BuildControls";
import { drawLevel, missColors } from "./draw";
import { buildChildren, buildReplay, drawnCount, hitNode, levelAtStep, levelCounts, opNodesOnLevel } from "./layout";
import { LevelMinimap } from "./LevelMinimap";
import { baseRate } from "./replay";
import { SidePanel } from "./SidePanel";
import { clampView, HOME, panBy, toUnit, zoomAt, type View } from "./viewport";

const MARGIN = 12;

export function Structure2d({ className }: { className?: string }) {
  const tree = useStore((s) => s.tree);
  const nodeRow = useStore((s) => s.nodeRow);
  const trace = useStore((s) => s.trace);
  const sim = useStore((s) => s.sim);
  const selectedOp = useStore((s) => s.selectedOp);
  const opStep = useStore((s) => s.step);
  const cur = useStore(currentEvent);
  const replayStep = useStore((s) => s.replayStep);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const viewLevel = useStore((s) => s.viewLevel);
  const hoverRow = useStore((s) => s.hoverRow);
  const selectedRow = useStore((s) => s.selectedRow);
  const setReplay = useStore((s) => s.setReplay);
  const setHoverRow = useStore((s) => s.setHoverRow);
  const setSelectedRow = useStore((s) => s.setSelectedRow);

  const [box, { w, h }] = useElementSize<HTMLDivElement>();
  const pointSize = useStore((s) => s.pointSize);
  const showOpPath = useStore((s) => s.showOpPath);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<View>(HOME);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const replay = useMemo(() => (tree ? buildReplay(tree) : null), [tree]);
  const kids = useMemo(() => (tree ? buildChildren(tree, nodeRow) : new Map<number, number[]>()), [tree, nodeRow]);
  const hot = useMemo(() => (sim ? missColors(sim, nodeRow) : null), [sim, nodeRow]);
  const total = tree?.id.length ?? 0;
  const size = Math.max(0, Math.floor(Math.min(w, h)) - 2 * MARGIN);

  // Advance the replay with the clock; stop at the end.
  useEffect(() => {
    if (!playing || !total) return;
    let last = performance.now();
    let carry = 0;
    let raf = requestAnimationFrame(function frame(now) {
      carry += ((now - last) / 1000) * baseRate(total) * speed;
      last = now;
      const whole = Math.floor(carry);
      if (whole > 0) {
        carry -= whole;
        const next = Math.min(total, useStore.getState().replayStep + whole);
        setReplay(next >= total ? { replayStep: total, playing: false } : { replayStep: next });
      }
      raf = requestAnimationFrame(frame);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing, total, speed, setReplay]);

  const level = tree && replay ? (viewLevel ?? levelAtStep(replay, replayStep)) : 0;
  // A new level or tree is a different picture: start from the whole square.
  useEffect(() => setView(HOME), [level, tree]);
  // Keep the view inside the square when the canvas is resized.
  useEffect(() => setView((v) => clampView(v, size)), [size]);

  // Wheel zooms toward the cursor. A native listener: React's onWheel is passive and cannot preventDefault.
  const hasTree = !!tree;
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !size) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = cv.getBoundingClientRect();
      const factor = Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0015));
      setView((v) => zoomAt(v, ev.clientX - r.left, ev.clientY - r.top, factor, size));
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, [size, hasTree]);
  const rows = useMemo(
    () => (replay ? replay.order.slice(replay.start[level], replay.start[level] + replay.size[level]) : []),
    [replay, level],
  );
  const count = replay ? drawnCount(replay, level, replayStep) : 0;
  const counts = useMemo(() => (tree ? levelCounts(tree, level) : null), [tree, level]);
  const op = trace?.ops[selectedOp];
  const opRows = useMemo(
    () => (tree && trace && op ? opNodesOnLevel(tree, nodeRow, trace.events, op, opStep, level) : []),
    [tree, nodeRow, trace, op, opStep, level],
  );

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !tree || !size) return;
    const ctx = cv.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = cv.height = size * dpr;
    cv.style.width = cv.style.height = `${size}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const building = playing && count < rows.length;
    const evRow = cur >= 0 && trace ? (nodeRow.get(trace.events.node[cur]) ?? -1) : -1;
    drawLevel(
      ctx,
      tree,
      rows,
      count,
      size,
      {
        hot,
        plain: playing,
        fresh: building ? Math.max(1, Math.round(baseRate(total) * speed * 0.15)) : 0,
        hover: hoverRow >= 0 && tree.level[hoverRow] === level ? hoverRow : -1,
        selected: selectedRow >= 0 && tree.level[selectedRow] === level ? selectedRow : -1,
        opRows: playing || !showOpPath ? [] : opRows,
        opPoint: op && !playing ? op.point : null,
        opBox: op?.box && !playing ? op.box : null,
        currentRow: evRow >= 0 && tree.level[evRow] === level && !playing ? evRow : -1,
        pointSize,
      },
      view,
    );
  }, [
    tree,
    rows,
    count,
    size,
    hot,
    playing,
    speed,
    total,
    level,
    hoverRow,
    selectedRow,
    op,
    opRows,
    showOpPath,
    cur,
    trace,
    nodeRow,
    view,
    pointSize,
  ]);

  const hit = (ev: MouseEvent<HTMLCanvasElement>) => {
    if (!tree || !size) return -1;
    const r = ev.currentTarget.getBoundingClientRect();
    const [u, v] = toUnit(view, ev.clientX - r.left, ev.clientY - r.top, size);
    return hitNode(tree, rows, count, u, v, Math.max(4, pointSize / 2 + 2) / (size * view.k));
  };

  const onPointerDown = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (ev.button !== 0) return;
    drag.current = { x: ev.clientX, y: ev.clientY, moved: false };
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };
  const onPointerMove = (ev: PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return setHoverRow(hit(ev));
    const dx = ev.clientX - d.x,
      dy = ev.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    d.x = ev.clientX;
    d.y = ev.clientY;
    setView((v) => panBy(v, dx, dy, size));
  };
  const onPointerUp = () => {
    suppressClick.current = !!drag.current?.moved;
    drag.current = null;
  };

  // The measured box is always rendered: useElementSize attaches its observer
  // once, on mount, when there may be no tree yet.
  const body = (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={box} className="relative min-h-0 flex-1">
          {tree && replay ? (
            <>
              <div className="absolute inset-0 flex items-center justify-center">
                <canvas
                  ref={canvas}
                  className="cursor-grab touch-none active:cursor-grabbing"
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onMouseLeave={() => setHoverRow(-1)}
                  onClick={(ev) => {
                    if (suppressClick.current) suppressClick.current = false;
                    else setSelectedRow(hit(ev));
                  }}
                  onDoubleClick={() => setView(HOME)}
                  title="Wheel to zoom, drag to pan, double-click to reset"
                />
              </div>
              <div className="pointer-events-none absolute top-2 left-2.5 rounded bg-card/90 px-1.5 py-0.5 text-xs">
                <b>
                  Level {level} of {tree.levels - 1}
                </b>{" "}
                {counts && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {counts.cells.toLocaleString()} internal nodes · {counts.points.toLocaleString()} points
                  </span>
                )}
              </div>
              <div className="absolute top-2 right-2 bottom-2 flex">
                <LevelMinimap
                  tree={tree}
                  replay={replay}
                  shown={level}
                  step={replayStep}
                  onPick={(l) => setReplay({ viewLevel: l, playing: false })}
                />
              </div>
            </>
          ) : (
            <Note className="px-2.5">Build a tree to see its structure.</Note>
          )}
        </div>
        {tree && <BuildControls total={total} stepSize={Math.max(1, Math.round(baseRate(total) / 20))} />}
      </div>
      {tree && replay && (
        <SidePanel
          key={tree.tree_version}
          tree={tree}
          nodeRow={nodeRow}
          kids={kids}
          replay={replay}
          level={level}
          step={replayStep}
          hot={hot}
          onGoDown={(l) => setReplay({ viewLevel: l, playing: false })}
        />
      )}
    </div>
  );

  return (
    <Panel
      className={className}
      title="Structure"
      description="One skip level at a time, as a quadtree. Pick a level in the strip or watch the build replay from the sparsest level down."
    >
      {body}
    </Panel>
  );
}
