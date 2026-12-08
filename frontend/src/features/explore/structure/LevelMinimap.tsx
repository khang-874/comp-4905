// A strip of small pictures, one per skip level, top level first. The shown
// level is outlined and levels the replay has not reached yet are dimmed.

import { useEffect, useRef } from "react";
import type { TreeColumns } from "@/api/client";
import { cn } from "@/lib/utils";
import { drawThumbnail } from "./draw";
import type { Replay } from "./layout";

const SIZE = 40;

function Thumb({ tree, rows, level, shown, built, onPick }: ThumbProps) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = cv.current;
    if (!el) return;
    const ctx = el.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    el.width = el.height = SIZE * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawThumbnail(ctx, tree, rows, SIZE);
  }, [tree, rows]);
  return (
    <button
      type="button"
      onClick={() => onPick(level)}
      aria-label={`Show level ${level}`}
      aria-pressed={shown}
      className={cn(
        "flex items-center gap-1 rounded border bg-card p-0.5 text-[10px] tabular-nums",
        shown ? "border-primary ring-1 ring-primary" : "border-border",
        !built && "opacity-40",
      )}
    >
      <span className="w-3 text-right text-muted-foreground">{level}</span>
      <canvas ref={cv} style={{ width: SIZE, height: SIZE }} />
    </button>
  );
}

interface ThumbProps {
  tree: TreeColumns;
  rows: number[];
  level: number;
  shown: boolean;
  built: boolean;
  onPick: (level: number) => void;
}

export function LevelMinimap(props: {
  tree: TreeColumns;
  replay: Replay;
  shown: number;
  step: number;
  onPick: (level: number) => void;
}) {
  const { tree, replay, shown, step, onPick } = props;
  const levels = Array.from({ length: tree.levels }, (_, i) => tree.levels - 1 - i);
  return (
    <div className="flex max-h-full flex-col gap-1 overflow-y-auto rounded-md border bg-card/90 p-1 shadow-xs">
      {levels.map((l) => (
        <Thumb
          key={l}
          tree={tree}
          rows={replay.order.slice(replay.start[l], replay.start[l] + replay.size[l])}
          level={l}
          shown={l === shown}
          built={step > replay.start[l]}
          onPick={onPick}
        />
      ))}
    </div>
  );
}
