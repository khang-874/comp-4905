// Scatter of every traced access: time on x, memory address on y, coloured
// by which cache level served it.

import { useEffect, useMemo, useRef, type MouseEvent } from "react";
import { hideTip, showTip } from "@/components/CursorTooltip";
import { Legend, servedLegend } from "@/components/Legend";
import { Panel } from "@/components/Panel";
import { GRID, INK_2, PATH, servedColor } from "@/lib/colors";
import { bytes, fieldName, servedLabel } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import { currentEvent, useStore } from "@/state/store";
import { PAD, makeScale, rankBlocks } from "./addressTime";

export function AddressTime({ className }: { className?: string }) {
  const trace = useStore((s) => s.trace);
  const sim = useStore((s) => s.sim);
  const selectedOp = useStore((s) => s.selectedOp);
  const cur = useStore(currentEvent);
  const [box, { w, h }] = useElementSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);

  const block = sim?.levels[0].block ?? 64;
  const ranks = useMemo(() => (trace && sim ? rankBlocks(trace.events.addr, block) : null), [trace, sim, block]);
  const count = trace?.events.addr.length ?? 0;
  const scale = useMemo(() => (ranks && w && h ? makeScale(w, h, count, ranks) : null), [ranks, w, h, count]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !w || !h) return;
    const ctx = cv.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    cv.width = w * dpr;
    cv.height = h * dpr;
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!trace || !sim || !scale) return;
    const { xOf, yOf } = scale;

    ctx.strokeStyle = GRID;
    ctx.strokeRect(PAD.l + 0.5, PAD.t + 0.5, w - PAD.l - PAD.r, h - PAD.t - PAD.b);
    ctx.fillStyle = INK_2;
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      `access number (time →), ${count.toLocaleString()} accesses in ${trace.ops.length.toLocaleString()} operations`,
      PAD.l + (w - PAD.l - PAD.r) / 2,
      h - 10,
    );
    ctx.save();
    ctx.translate(14, PAD.t + (h - PAD.t - PAD.b) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("memory address (block rank) →", 0, 0);
    ctx.restore();

    // The selected operation's time span.
    const op = trace.ops[selectedOp];
    if (op && trace.ops.length > 1) {
      ctx.fillStyle = "rgba(235, 104, 52, 0.14)";
      const x0 = xOf(op.first),
        x1 = xOf(op.first + op.count - 1);
      ctx.fillRect(x0 - 1, PAD.t, Math.max(2, x1 - x0 + 2), h - PAD.t - PAD.b);
    }

    const size = Math.max(1.5, Math.min(6, (w - PAD.l - PAD.r) / Math.max(1, count)));
    // Hits first, misses on top, so the expensive accesses are never hidden.
    for (let level = 0; level <= sim.memory; level++) {
      ctx.fillStyle = servedColor(level, sim.memory);
      for (let e = 0; e < count; e++) {
        if (sim.served[e] !== level) continue;
        ctx.fillRect(xOf(e) - size / 2, yOf(e) - size / 2, size, size);
      }
    }
    if (cur >= 0) {
      ctx.strokeStyle = PATH;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(xOf(cur), yOf(cur), 6, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [trace, sim, scale, selectedOp, cur, count, w, h]);

  const onMove = (ev: MouseEvent<HTMLCanvasElement>) => {
    if (!trace || !sim || !scale || !count) return;
    const r = ev.currentTarget.getBoundingClientRect();
    const best = scale.nearest(ev.clientX - r.left, ev.clientY - r.top);
    if (best < 0) return hideTip();
    const { tree, nodeRow } = useStore.getState();
    const row = nodeRow.get(trace.events.node[best]);
    const offset = row === undefined || !tree ? 0 : trace.events.addr[best] - tree.addr[row];
    const served = sim.served[best];
    showTip(
      <>
        <div>
          <b>Access {best.toLocaleString()}</b>, operation #{trace.events.op[best]}
        </div>
        <div>
          node #{trace.events.node[best]}, skip level {trace.events.level[best]}
        </div>
        <div>
          {fieldName(
            offset,
            trace.events.size[best],
            tree?.node_bytes ?? 64,
            tree?.variant,
            row !== undefined && tree?.k[row] === 0,
          )}
        </div>
        <div>0x{trace.events.addr[best].toString(16)}</div>
        <div>{served === 255 ? "free (not an access)" : servedLabel(served, sim.levels)}</div>
      </>,
      ev.clientX,
      ev.clientY,
    );
  };

  // Clicking selects the operation under the pointer.
  const onClick = (ev: MouseEvent<HTMLCanvasElement>) => {
    if (!trace || !scale || !count) return;
    const e = scale.eventAt(ev.clientX - ev.currentTarget.getBoundingClientRect().left);
    if (e < 0 || e >= count) return;
    useStore.getState().selectOp(trace.events.op[e]);
  };

  return (
    <Panel
      className={className}
      title="Address over time"
      description={
        ranks &&
        `One mark per access. Height is the cache block's rank among the ${ranks.distinct.toLocaleString()} blocks (${bytes(block)} each) this trace touches, in address order; gaps between blocks are removed.`
      }
      legend={sim && <Legend items={servedLegend(sim.levels)} />}
    >
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden">
        <canvas ref={canvas} onMouseMove={onMove} onMouseLeave={hideTip} onClick={onClick} />
      </div>
    </Panel>
  );
}
