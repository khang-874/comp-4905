// A thin vertical grip on the right edge of the controls card: drag (or press the arrow keys) to change its width,
// double-click to reset. It sits in the gap between the card and the panel beside it, so the parent must be `relative`.

import type { KeyboardEvent, PointerEvent } from "react";
import { cn } from "@/lib/utils";
import { DEFAULT_WIDTH, MAX_WIDTH, MIN_WIDTH, useControlsWidth } from "@/state/controlsWidth";

export function ResizeHandle({ className }: { className?: string }) {
  const width = useControlsWidth((s) => s.width);
  const setWidth = useControlsWidth((s) => s.setWidth);
  const onPointerDown = (ev: PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return;
    const x0 = ev.clientX;
    const w0 = useControlsWidth.getState().width;
    const el = ev.currentTarget;
    el.setPointerCapture(ev.pointerId);
    const move = (e: globalThis.PointerEvent) => setWidth(w0 + e.clientX - x0);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const onKeyDown = (ev: KeyboardEvent<HTMLDivElement>) => {
    const d = ev.key === "ArrowLeft" ? -16 : ev.key === "ArrowRight" ? 16 : 0;
    if (!d) return;
    ev.preventDefault();
    setWidth(width + d);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the controls"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      className={cn(
        "absolute top-0 -right-2 h-full w-2 cursor-col-resize touch-none rounded-full transition-colors hover:bg-primary/30 focus-visible:bg-primary/40 focus-visible:outline-none active:bg-primary/40",
        className,
      )}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
    />
  );
}
