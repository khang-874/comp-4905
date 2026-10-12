// Layout of the node-link diagram: only the visible nodes (roots, and the
// children of open nodes that the replay has built), tidy and top-down.

export interface LaidNode {
  row: number;
  x: number; // in slots: leaves of the visible tree are consecutive integers
  y: number; // depth
  parent: number; // row, or -1
  hasKids: boolean; // has built children, shown or not
  open: boolean;
}

export interface TreeLayout {
  nodes: LaidNode[];
  width: number; // slots
  height: number; // depth levels
}

export function layoutTree(
  roots: number[],
  kids: Map<number, number[]>,
  open: Set<number>,
  exists: (row: number) => boolean,
): TreeLayout {
  const nodes: LaidNode[] = [];
  let slot = 0;
  let height = 0;
  const place = (row: number, depth: number, parent: number): number => {
    const ch = (kids.get(row) ?? []).filter(exists);
    const isOpen = open.has(row) && ch.length > 0;
    const at = nodes.length;
    nodes.push({ row, x: 0, y: depth, parent, hasKids: ch.length > 0, open: isOpen });
    height = Math.max(height, depth + 1);
    if (!isOpen) nodes[at].x = slot++;
    else {
      const xs = ch.map((c) => place(c, depth + 1, row));
      nodes[at].x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    return nodes[at].x;
  };
  for (const r of roots.filter(exists)) place(r, 0, -1);
  return { nodes, width: slot, height };
}
