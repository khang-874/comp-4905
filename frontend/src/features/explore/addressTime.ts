// Layout and hit-testing for the address-over-time scatter.

export const PAD = { l: 44, r: 10, t: 6, b: 30 };

export interface BlockRanks {
  rank: Float64Array; // per event: rank of its cache block among the blocks touched
  ranks: number; // number of distinct blocks, at least 1
  distinct: number;
}

export function rankBlocks(addr: number[], block: number): BlockRanks {
  const n = addr.length;
  const blocks = new Float64Array(n);
  for (let e = 0; e < n; e++) blocks[e] = Math.floor(addr[e] / block);
  const distinct = Array.from(new Set(blocks)).sort((a, b) => a - b);
  const index = new Map<number, number>();
  distinct.forEach((b, i) => index.set(b, i));
  const rank = new Float64Array(n);
  for (let e = 0; e < n; e++) rank[e] = index.get(blocks[e])!;
  return { rank, ranks: Math.max(1, distinct.length), distinct: distinct.length };
}

export interface Scale {
  xOf(e: number): number;
  yOf(e: number): number;
  // Event whose column is under pixel x; may be out of range.
  eventAt(x: number): number;
  // Nearest mark within a few pixels of the pointer, or -1.
  nearest(mx: number, my: number): number;
}

export function makeScale(w: number, h: number, count: number, r: BlockRanks): Scale {
  const plotW = w - PAD.l - PAD.r;
  const xOf = (e: number) => PAD.l + ((e + 0.5) / Math.max(1, count)) * plotW;
  const yOf = (e: number) => h - PAD.b - ((r.rank[e] + 0.5) / r.ranks) * (h - PAD.t - PAD.b);
  const eventAt = (x: number) => Math.round(((x - PAD.l) / plotW) * count - 0.5);
  const nearest = (mx: number, my: number) => {
    const centre = eventAt(mx);
    const span = Math.ceil((8 / plotW) * count) + 1;
    let best = -1,
      bestD = 12 * 12;
    for (let e = Math.max(0, centre - span); e <= Math.min(count - 1, centre + span); e++) {
      const d = (xOf(e) - mx) ** 2 + (yOf(e) - my) ** 2;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  };
  return { xOf, yOf, eventAt, nearest };
}
