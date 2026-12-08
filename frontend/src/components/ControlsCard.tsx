// The controls column of a tab: a rounded card on the left, as in the Quadtree and Octree tabs. It scrolls by itself, and
// its width is the one every tab shares; drag the edge to change it.

import type { ReactNode } from "react";
import { useControlsWidth } from "@/state/controlsWidth";
import { ResizeHandle } from "./ResizeHandle";

export function ControlsCard({ children }: { children: ReactNode }) {
  const width = useControlsWidth((s) => s.width);
  return (
    <div className="relative h-full shrink-0" style={{ width }}>
      <aside className="h-full overflow-y-auto rounded-md border bg-card px-3.5 py-3 text-sm">{children}</aside>
      <ResizeHandle />
    </div>
  );
}
