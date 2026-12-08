// The controls column of a tab: a rounded card on the left, as in the Quadtree and Octree tabs. It scrolls by itself.

import type { ReactNode } from "react";

export function ControlsCard({ children }: { children: ReactNode }) {
  return (
    <aside className="h-full w-[330px] shrink-0 overflow-y-auto rounded-md border bg-card px-3.5 py-3 text-sm">
      {children}
    </aside>
  );
}
