// Every cache block that holds part of the tree, in address order, as one
// cell each. Shows how the allocator laid the nodes out and which blocks the
// trace paid for.

import { IDLE, PATH, bytes, hideTip, ramp, showTip } from "../colors";
import { on, state } from "../state/store";

export function initMemoryMap(root: HTMLElement, sub: HTMLElement): void {
  const legend = document.createElement("div");
  legend.className = "legend";
  root.parentElement!.insertBefore(legend, root);
  const canvas = document.createElement("canvas");
  root.append(canvas);
  const ctx = canvas.getContext("2d")!;

  let blocks: number[] = []; // block numbers, ascending
  let index = new Map<number, number>();
  let nodesIn: Uint32Array = new Uint32Array(0);
  let levelMask: Uint32Array = new Uint32Array(0); // bit i = block holds a node of skip level i
  let accesses = new Uint32Array(0), misses = new Uint32Array(0);
  let inOp = new Uint8Array(0);
  let maxMiss = 1;
  let cell = 4, cols = 1, blockSize = 64;

  function compute() {
    const t = state.tree;
    blockSize = state.sim?.levels[0].block ?? 64;
    if (!t) {
      blocks = [];
      return;
    }
    const set = new Set<number>();
    for (let i = 0; i < t.addr.length; i++) {
      const a = Math.floor(t.addr[i] / blockSize), b = Math.floor((t.addr[i] + t.node_bytes - 1) / blockSize);
      for (let x = a; x <= b; x++) set.add(x);
    }
    blocks = Array.from(set).sort((a, b) => a - b);
    index = new Map();
    blocks.forEach((b, i) => index.set(b, i));
    nodesIn = new Uint32Array(blocks.length);
    levelMask = new Uint32Array(blocks.length);
    for (let i = 0; i < t.addr.length; i++) {
      const a = Math.floor(t.addr[i] / blockSize), b = Math.floor((t.addr[i] + t.node_bytes - 1) / blockSize);
      for (let x = a; x <= b; x++) {
        const j = index.get(x)!;
        nodesIn[j]++;
        levelMask[j] |= 1 << t.level[i];
      }
    }
    accesses = new Uint32Array(blocks.length);
    misses = new Uint32Array(blocks.length);
    inOp = new Uint8Array(blocks.length);
    maxMiss = 1;
    const tr = state.trace, s = state.sim;
    if (tr && s) {
      const op = tr.ops[state.selectedOp];
      for (let e = 0; e < tr.events.addr.length; e++) {
        if (s.served[e] === 255) continue;
        const j = index.get(Math.floor(tr.events.addr[e] / blockSize));
        if (j === undefined) continue; // node freed since
        accesses[j]++;
        if (s.served[e] > 0) maxMiss = Math.max(maxMiss, ++misses[j]);
        if (op && e >= op.first && e < op.first + op.count) inOp[j] = 1;
      }
    }
    const span = blocks.length ? (blocks[blocks.length - 1] - blocks[0] + 1) * blockSize : 0;
    sub.textContent = `${blocks.length.toLocaleString()} blocks of ${bytes(blockSize)} hold the tree, spread over ${bytes(span)} of address space. Left to right, top to bottom in address order; unused blocks between them are not drawn.`;
    legend.innerHTML = `<span><i style="background:${IDLE}"></i>not touched</span>
      <span><i style="background:${ramp(0)}"></i>touched, no miss</span>
      <span><i style="background:${ramp(0.5)}"></i>some misses</span>
      <span><i style="background:${ramp(1)}"></i>most misses (${maxMiss})</span>
      <span><i style="background:${PATH}"></i>used by the selected operation</span>`;
  }

  function color(j: number): string {
    if (!accesses[j]) return IDLE;
    return misses[j] ? ramp(0.25 + (0.75 * Math.log1p(misses[j])) / Math.log1p(maxMiss)) : ramp(0);
  }

  function draw() {
    const w = root.clientWidth, hAvail = root.clientHeight;
    if (!w || !hAvail || !blocks.length) {
      canvas.width = canvas.height = 0;
      return;
    }
    // Largest cell that fits without scrolling, between 2 and 14 px.
    cell = Math.max(2, Math.min(14, Math.floor(Math.sqrt((w * hAvail) / blocks.length))));
    cols = Math.max(1, Math.floor(w / cell));
    let rows = Math.ceil(blocks.length / cols);
    while (cell > 2 && rows * cell > hAvail) {
      cell--;
      cols = Math.max(1, Math.floor(w / cell));
      rows = Math.ceil(blocks.length / cols);
    }
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = rows * cell * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${rows * cell}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const gap = cell >= 5 ? 1 : 0;
    for (let j = 0; j < blocks.length; j++) {
      ctx.fillStyle = color(j);
      ctx.fillRect((j % cols) * cell, Math.floor(j / cols) * cell, cell - gap, cell - gap);
    }
    ctx.strokeStyle = PATH;
    ctx.lineWidth = cell >= 5 ? 2 : 1;
    for (let j = 0; j < blocks.length; j++) {
      if (!inOp[j]) continue;
      ctx.strokeRect((j % cols) * cell + 0.5, Math.floor(j / cols) * cell + 0.5, Math.max(1, cell - gap - 1), Math.max(1, cell - gap - 1));
    }
  }

  canvas.onmousemove = (ev) => {
    const r = canvas.getBoundingClientRect();
    const j = Math.floor((ev.clientY - r.top) / cell) * cols + Math.floor((ev.clientX - r.left) / cell);
    if (j < 0 || j >= blocks.length) return hideTip();
    const lv: number[] = [];
    for (let i = 0; i < 32; i++) if (levelMask[j] & (1 << i)) lv.push(i);
    showTip(
      `<b>Block 0x${(blocks[j] * blockSize).toString(16)}</b>
holds part of ${nodesIn[j]} node${nodesIn[j] === 1 ? "" : "s"}, skip level${lv.length === 1 ? "" : "s"} ${lv.join(", ")}
${accesses[j]} accesses, ${misses[j]} misses in this trace${inOp[j] ? "\nused by the selected operation" : ""}`,
      ev.clientX,
      ev.clientY,
    );
  };
  canvas.onmouseleave = hideTip;

  const refresh = () => {
    compute();
    draw();
  };
  new ResizeObserver(draw).observe(root);
  on(["tree", "sim", "trace", "select"], refresh);
}
