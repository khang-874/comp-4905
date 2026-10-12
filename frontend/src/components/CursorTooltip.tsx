// A tooltip that follows the pointer, for marks drawn on a canvas (there is
// no element to anchor to). Rendered once in App; views call showTip/hideTip.

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { create } from "zustand";

interface Tip {
  content: ReactNode;
  x: number;
  y: number;
}

const useTip = create<{ tip: Tip | null }>()(() => ({ tip: null }));

export const showTip = (content: ReactNode, x: number, y: number) => useTip.setState({ tip: { content, x, y } });
export const hideTip = () => useTip.setState({ tip: null });

export function CursorTooltip() {
  const tip = useTip((s) => s.tip);
  const ref = useRef<HTMLDivElement>(null);
  // Placed after layout, so it can be kept inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !tip) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.min(tip.x + 14, window.innerWidth - r.width - 8)}px`;
    el.style.top = `${Math.min(tip.y + 14, window.innerHeight - r.height - 8)}px`;
  }, [tip]);
  if (!tip) return null;
  return (
    <div
      ref={ref}
      className="pointer-events-none fixed z-50 max-w-80 rounded bg-[#1a1a19] px-2 py-1.5 text-xs text-[#f0efec] [&_b]:font-semibold"
    >
      {tip.content}
    </div>
  );
}
