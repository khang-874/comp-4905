// What each operation does, in plain words, for the Quadtree tab's "The operation" section. The descriptions follow
// docs/paper-notes.md: point location, insert and erase are the paper's; the range and nearest-neighbour searches use
// the skip levels only to find where to start (and, for the critical-square search, to carry the critical cells down).

import type { Events, OpInfo } from "@/api/client";

const WHAT: Record<string, string> = {
  locate:
    "Point location. The search starts at the root of the top skip level and goes down to the child cell that holds the point. When that level has no smaller cell around the point, it follows the `down` link to the same cell one level lower and goes on, until level 0 either reaches the point's leaf or shows that it is not stored.",
  insert:
    "Insert. The point is located first, then added on level 0 and, by chance, on some of the levels above it (each level keeps about half of the one below). Every new cell is linked to its copy one level down by walking up from the point's leaf on that lower level.",
  erase:
    "Delete. The point is located, then removed level by level, top level first, so that no `down` link ever points to a node that has been freed.",
  range:
    "Approximate range query, box. The skip levels find the smallest cell that contains the query box; below it the search walks level 0 directly. Every point inside the box is reported, and nothing farther than epsilon times the box's side outside it.",
  range_ball:
    "Approximate range query, ball. The region is a ball and a ring around it: cells that miss the ball are skipped, cells inside the ball grown by epsilon are reported whole, and the rest are searched. The skip levels find the smallest cell around the ball, then level 0 is walked.",
  range_critical:
    "Approximate range query, ball, as in the paper. The critical squares (cells that the ball's boundary crosses and that no child covers alone) are found on the top level, then on each level down through the `down` links, and level 0 reports the points under them.",
  nn: "Approximate nearest neighbour. The skip levels locate the query point and give a first candidate; a best-first search over level 0 then stops once no cell can beat the candidate by a factor of 1 + epsilon, so the answer is within 1 + epsilon of the true nearest distance.",
};

export function describe(op: string): string {
  return WHAT[op] ?? "";
}

// The skip levels the operation read from, highest first, or null when it read nothing.
export function levelsVisited(ev: Events, op: OpInfo): { top: number; bottom: number } | null {
  let top = -1;
  let bottom = Infinity;
  for (let e = op.first; e < op.first + op.count; e++) {
    if (ev.access[e] !== 0) continue; // reads only: a write or allocation is not a step down
    top = Math.max(top, ev.level[e]);
    bottom = Math.min(bottom, ev.level[e]);
  }
  return top < 0 ? null : { top, bottom };
}
