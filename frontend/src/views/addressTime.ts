// Scatter of every traced access: time on x, memory address on y, coloured
// by which cache level served it.

import { INK_2, GRID, PATH, bytes, fieldName, hideTip, legendHtml, servedColor, servedLabel, showTip } from "../colors";
import { currentEvent, emit, on, state } from "../state/store";

const PAD = { l: 44, r: 10, t: 6, b: 30 };

export function initAddressTime(root: HTMLElement, sub: HTMLElement): void {
  const legend = document.createElement("div");
  legend.className = "legend";
  root.parentElement!.insertBefore(legend, root);
  const canvas = document.createElement("canvas");
  root.append(canvas);
  const ctx = canvas.getContext("2d")!;

  // y position of each event: rank of its cache block among the blocks touched.
  let rank = new Float64Array(0);
  let ranks = 1;
  let first = 0, count = 0;
  let w = 0, h = 0;

  const xOf = (e: number) => PAD.l + ((e - first + 0.5) / Math.max(1, count)) * (w - PAD.l - PAD.r);
  const yOf = (e: number) => h - PAD.b - ((rank[e] + 0.5) / ranks) * (h - PAD.t - PAD.b);

  function layout() {
    const t = state.trace;
    if (!t) return;
    const block = state.sim?.levels[0].block ?? 64;
    const n = t.events.addr.length;
    const blocks = new Float64Array(n);
    for (let e = 0; e < n; e++) blocks[e] = Math.floor(t.events.addr[e] / block);
    const distinct = Array.from(new Set(blocks)).sort((a, b) => a - b);
    const index = new Map<number, number>();
    distinct.forEach((b, i) => index.set(b, i));
    rank = new Float64Array(n);
    for (let e = 0; e < n; e++) rank[e] = index.get(blocks[e])!;
    ranks = Math.max(1, distinct.length);
    sub.textContent = `One mark per access. Height is the cache block's rank among the ${distinct.length.toLocaleString()} blocks (${bytes(block)} each) this trace touches, in address order; gaps between blocks are removed.`;
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    w = root.clientWidth;
    h = root.clientHeight;
    if (!w || !h) return;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const t = state.trace, s = state.sim;
    if (!t || !s || rank.length !== t.events.addr.length) return;
    first = 0;
    count = t.events.addr.length;

    ctx.strokeStyle = GRID;
    ctx.strokeRect(PAD.l + 0.5, PAD.t + 0.5, w - PAD.l - PAD.r, h - PAD.t - PAD.b);
    ctx.fillStyle = INK_2;
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`access number (time →), ${count.toLocaleString()} accesses in ${t.ops.length.toLocaleString()} operations`, PAD.l + (w - PAD.l - PAD.r) / 2, h - 10);
    ctx.save();
    ctx.translate(14, PAD.t + (h - PAD.t - PAD.b) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("memory address (block rank) →", 0, 0);
    ctx.restore();

    // The selected operation's time span.
    const op = t.ops[state.selectedOp];
    if (op && t.ops.length > 1) {
      ctx.fillStyle = "rgba(235, 104, 52, 0.14)";
      const x0 = xOf(op.first) , x1 = xOf(op.first + op.count - 1);
      ctx.fillRect(x0 - 1, PAD.t, Math.max(2, x1 - x0 + 2), h - PAD.t - PAD.b);
    }

    const size = Math.max(1.5, Math.min(6, (w - PAD.l - PAD.r) / Math.max(1, count)));
    // Hits first, misses on top, so the expensive accesses are never hidden.
    for (let level = 0; level <= s.memory; level++) {
      ctx.fillStyle = servedColor(level, s.memory);
      for (let e = 0; e < count; e++) {
        if (s.served[e] !== level) continue;
        ctx.fillRect(xOf(e) - size / 2, yOf(e) - size / 2, size, size);
      }
    }
    const cur = currentEvent();
    if (cur >= 0) {
      ctx.strokeStyle = PATH;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(xOf(cur), yOf(cur), 6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  canvas.onmousemove = (ev) => {
    const t = state.trace, s = state.sim;
    if (!t || !s || !count) return;
    const r = canvas.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const centre = Math.round(((mx - PAD.l) / (w - PAD.l - PAD.r)) * count - 0.5);
    // Nearest mark within a few pixels of the pointer.
    const span = Math.ceil((8 / (w - PAD.l - PAD.r)) * count) + 1;
    let best = -1, bestD = 12 * 12;
    for (let e = Math.max(0, centre - span); e <= Math.min(count - 1, centre + span); e++) {
      const d = (xOf(e) - mx) ** 2 + (yOf(e) - my) ** 2;
      if (d < bestD) (bestD = d), (best = e);
    }
    if (best < 0) return hideTip();
    const row = state.nodeRow.get(t.events.node[best]);
    const offset = row === undefined || !state.tree ? 0 : t.events.addr[best] - state.tree.addr[row];
    const served = s.served[best];
    showTip(
      `<b>Access ${best.toLocaleString()}</b>, operation #${t.events.op[best]}
node #${t.events.node[best]}, skip level ${t.events.level[best]}
${fieldName(offset, t.events.size[best], state.tree?.node_bytes ?? 64)}
0x${t.events.addr[best].toString(16)}
${served === 255 ? "free (not an access)" : servedLabel(served, s.levels)}`,
      ev.clientX,
      ev.clientY,
    );
  };
  canvas.onmouseleave = hideTip;
  canvas.onclick = (ev) => {
    // Clicking selects the operation under the pointer.
    const t = state.trace;
    if (!t || !count) return;
    const r = canvas.getBoundingClientRect();
    const e = Math.round(((ev.clientX - r.left - PAD.l) / (w - PAD.l - PAD.r)) * count - 0.5);
    if (e < 0 || e >= count) return;
    state.selectedOp = t.events.op[e];
    state.step = -1;
    emit("select");
  };

  new ResizeObserver(draw).observe(root);
  on(["sim"], () => {
    legend.innerHTML = state.sim ? legendHtml(state.sim.levels) : "";
    layout();
    draw();
  });
  on(["trace", "select"], draw);
}
