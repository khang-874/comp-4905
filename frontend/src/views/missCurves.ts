// Misses per operation as the tree grows. Runs sweeps on the backend and
// overlays saved result files, including ones produced on other machines.

import { api, type ResultDoc, type Run } from "../api/client";
import { GRID, INK_2, SERIES, SURFACE, hideTip, showTip } from "../colors";
import { el as h } from "../dom";
import { state } from "../state/store";

interface Source {
  name: string;
  doc: ResultDoc;
  shown: boolean;
}

interface Series {
  label: string;
  points: { n: number; v: number }[];
}

const sources: Source[] = [];
const MAX_SERIES = SERIES.length;

// Every metric a run can carry, as label -> value.
function metricsOf(run: Run): Map<string, number> {
  const m = new Map<string, number>();
  for (const model of run.sim?.models ?? []) {
    model.levels.forEach((l, i) => {
      const name = model.name === "machine" ? `Simulated ${l.name} misses / operation (machine model)` : `Simulated misses / operation (${model.name})`;
      m.set(name, model.miss_per_op[i]);
    });
    if (model.name === "machine") m.set("Node-field accesses / operation", model.access_per_op);
  }
  if (run.hw) {
    m.set("Measured time / operation (ns)", run.hw.ns_per_op);
    for (const [name, c] of Object.entries(run.hw.counters)) if (c) m.set(`Measured ${name} / operation`, c.per_op);
  }
  if (run.sim) m.set("Level-0 mean depth", run.sim.tree.mean_depth0);
  return m;
}

function collect(metric: string): Series[] {
  const shown = sources.filter((s) => s.shown);
  const hosts = new Set(shown.map((s) => s.doc.machine.host));
  const byKey = new Map<string, Series>();
  for (const src of shown) {
    for (const run of src.doc.runs) {
      const v = metricsOf(run).get(metric);
      if (v === undefined) continue;
      const c = run.config;
      const parts = [c.dist, c.alloc, c.op];
      if (hosts.size > 1) parts.unshift(src.doc.machine.host);
      if (src.doc.label) parts.push(src.doc.label);
      const label = parts.join(" · ");
      if (!byKey.has(label)) byKey.set(label, { label, points: [] });
      byKey.get(label)!.points.push({ n: c.n, v });
    }
  }
  const out = Array.from(byKey.values());
  out.forEach((s) => s.points.sort((a, b) => a.n - b.n));
  return out;
}

function allMetrics(): string[] {
  const set = new Set<string>();
  for (const s of sources) if (s.shown) for (const r of s.doc.runs) for (const k of metricsOf(r).keys()) set.add(k);
  return Array.from(set).sort();
}

const fmt = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
const fmtN = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(n));

function renderChart(box: HTMLElement, metric: string): void {
  const all = collect(metric);
  const series = all.slice(0, MAX_SERIES);
  const body = box.querySelector<HTMLElement>(".body")!;
  body.innerHTML = "";
  if (!series.length) {
    body.append(h("div", { className: "note", textContent: "No data for this metric yet. Run a sweep or tick a result file." }));
    return;
  }
  const W = 640, H = 300, P = { l: 46, r: 16, t: 10, b: 34 };
  const ns = Array.from(new Set(series.flatMap((s) => s.points.map((p) => p.n)))).sort((a, b) => a - b);
  const lo = Math.log(ns[0]), hi = Math.log(ns[ns.length - 1]);
  const max = Math.max(...series.flatMap((s) => s.points.map((p) => p.v))) || 1;
  const x = (n: number) => (hi === lo ? (P.l + W - P.r) / 2 : P.l + ((Math.log(n) - lo) / (hi - lo)) * (W - P.l - P.r));
  const y = (v: number) => H - P.b - (v / max) * (H - P.t - P.b);

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${metric} against number of points">`;
  for (const t of ticks)
    svg += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(t)}" y2="${y(t)}" stroke="${GRID}"/><text x="${P.l - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="${INK_2}">${fmt(t)}</text>`;
  // Label at most ~8 x positions so they never collide.
  const every = Math.ceil(ns.length / 8);
  ns.forEach((n, i) => {
    if (i % every === 0 || i === ns.length - 1)
      svg += `<text x="${x(n)}" y="${H - P.b + 15}" text-anchor="middle" font-size="11" fill="${INK_2}">${fmtN(n)}</text>`;
  });
  svg += `<text x="${(P.l + W - P.r) / 2}" y="${H - 4}" text-anchor="middle" font-size="11" fill="${INK_2}">points in the tree (log scale)</text>`;
  series.forEach((s, i) => {
    const d = s.points.map((p, j) => `${j ? "L" : "M"}${x(p.n).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    svg += `<path d="${d}" fill="none" stroke="${SERIES[i]}" stroke-width="2" stroke-linejoin="round"/>`;
    for (const p of s.points) svg += `<circle cx="${x(p.n)}" cy="${y(p.v)}" r="4" fill="${SERIES[i]}" stroke="${SURFACE}" stroke-width="2"/>`;
  });
  svg += `<line class="cross" y1="${P.t}" y2="${H - P.b}" stroke="${INK_2}" stroke-dasharray="3 3" visibility="hidden"/>`;
  svg += `<rect class="hit" x="${P.l}" y="${P.t}" width="${W - P.l - P.r}" height="${H - P.t - P.b}" fill="transparent"/></svg>`;
  body.innerHTML = svg;

  const el = body.querySelector("svg")!;
  const cross = el.querySelector<SVGLineElement>(".cross")!;
  el.querySelector<SVGRectElement>(".hit")!.onmousemove = (ev) => {
    const r = el.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const n = ns.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a));
    cross.setAttribute("x1", String(x(n)));
    cross.setAttribute("x2", String(x(n)));
    cross.setAttribute("visibility", "visible");
    const rows = series
      .map((s, i) => ({ s, i, p: s.points.find((p) => p.n === n) }))
      .filter((r) => r.p)
      .sort((a, b) => b.p!.v - a.p!.v)
      .map((r) => `<span style="color:${SERIES[r.i]}">●</span> ${r.s.label}: <b>${fmt(r.p!.v)}</b>`);
    showTip(`<b>n = ${n.toLocaleString()}</b>\n${rows.join("\n")}`, ev.clientX, ev.clientY);
  };
  el.onmouseleave = () => {
    cross.setAttribute("visibility", "hidden");
    hideTip();
  };

  if (series.length > 1 || all.length > MAX_SERIES) {
    const legend = h("div", { className: "legend" });
    legend.innerHTML = series.map((s, i) => `<span><i class="line" style="background:${SERIES[i]}"></i>${s.label}</span>`).join("");
    body.append(legend);
  }
  if (all.length > MAX_SERIES)
    body.append(h("div", { className: "note", textContent: `Showing the first ${MAX_SERIES} of ${all.length} series. Untick some result sets to see the rest.` }));

  const table = h("table");
  table.innerHTML =
    `<tr><th>n</th>${series.map((s) => `<th>${s.label}</th>`).join("")}</tr>` +
    ns.map((n) => `<tr><td>${n.toLocaleString()}</td>${series.map((s) => `<td>${fmt(s.points.find((p) => p.n === n)?.v ?? NaN)}</td>`).join("")}</tr>`).join("");
  const details = h("details", {}, h("summary", { textContent: "Table" }), table);
  body.append(details);
}

export function initMissCurves(root: HTMLElement): void {
  const m = state.machine!;
  const text = (v: string) => h("input", { type: "text", value: v });
  const checks = (names: string[], on: string[]) => {
    const box = h("div", { className: "checks" });
    for (const n of names) box.append(h("label", {}, h("input", { type: "checkbox", value: n, checked: on.includes(n) }), n));
    return box;
  };
  const picked = (box: HTMLElement) => Array.from(box.querySelectorAll<HTMLInputElement>("input:checked")).map((i) => i.value);
  const field = (label: string, c: HTMLElement) => h("div", { className: "field" }, h("label", { textContent: label }), c);
  const list = (s: string) => s.split(",").map((v) => Number(v.trim())).filter((v) => v > 0);

  const ns = text("1000,3000,10000,30000,100000");
  const dists = checks(m.distributions, ["uniform"]);
  const allocs = checks(m.allocators, ["malloc"]);
  const op = h("select");
  for (const o of m.operations) op.append(h("option", { value: o, textContent: o }));
  const Bs = text("64,4096");
  const Ms = text("32768");
  const hw = h("input", { type: "checkbox", checked: true });
  const save = h("input", { type: "checkbox" });
  const label = text("");
  const go = h("button", { className: "primary", textContent: "Run sweep" });
  const msg = h("span", { className: "note" });

  const form = h(
    "div",
    { className: "curve-form" },
    field("Point counts", ns),
    field("Operation", op),
    field("Distributions", dists),
    field("Node placement", allocs),
    field("Ideal B (bytes)", Bs),
    field("Ideal M (bytes)", Ms),
    field("Label", label),
    h(
      "div",
      { className: "actions" },
      go,
      h("label", {}, hw, " measure hardware counters on the server machine"),
      h("label", {}, save, " save to results/"),
      msg,
    ),
  );

  const charts = h("div", { className: "charts" });
  const sourceBox = h("div", { className: "sources" });
  root.append(form, charts, sourceBox);

  const chartBoxes: { box: HTMLElement; select: HTMLSelectElement; want: string }[] = [];
  for (const want of ["Simulated L1 misses / operation (machine model)", "Measured L1d-load-misses / operation", "Measured time / operation (ns)", "Simulated misses / operation (ideal B=64 M=32768)"]) {
    const select = h("select");
    const box = h("div", { className: "chart" }, h("div", { className: "head" }, select), h("div", { className: "sub", textContent: "On the log x-axis, a straight line means growth proportional to log n." }), h("div", { className: "body" }));
    charts.append(box);
    const entry = { box, select, want };
    select.onchange = () => {
      entry.want = select.value;
      renderChart(box, entry.want);
    };
    chartBoxes.push(entry);
  }

  function refresh() {
    const metrics = allMetrics();
    for (const c of chartBoxes) {
      c.select.innerHTML = "";
      for (const k of metrics) c.select.append(h("option", { value: k, textContent: k }));
      if (!metrics.includes(c.want) && metrics.length) c.select.append(h("option", { value: c.want, textContent: `${c.want} (no data)` }));
      c.select.value = c.want;
      renderChart(c.box, c.want);
    }
    sourceBox.innerHTML = "<h2>Result sets</h2>";
    const ul = h("ul");
    for (const s of sources) {
      const cb = h("input", { type: "checkbox", checked: s.shown });
      cb.onchange = () => {
        s.shown = cb.checked;
        refresh();
      };
      const d = s.doc;
      ul.append(h("li", {}, h("label", {}, cb, ` ${s.name}`), h("small", { textContent: `${d.machine.cpu} · ${d.runs.length} runs · ${d.created}${d.label ? " · " + d.label : ""}` })));
    }
    if (!sources.length) ul.append(h("li", {}, h("small", { textContent: "Nothing yet. Run a sweep above, or put result files from `make bench` (on any machine) into results/." })));
    sourceBox.append(ul);
  }

  go.onclick = async () => {
    go.disabled = true;
    msg.textContent = "Running… large point counts with hardware counters can take a minute.";
    try {
      const doc = await api.sweep({
        ns: list(ns.value),
        dists: picked(dists),
        allocs: picked(allocs),
        op: op.value,
        Bs: list(Bs.value),
        Ms: list(Ms.value),
        hardware: hw.checked,
        save: save.checked,
        label: label.value,
        queries: 100000,
        sim_queries: 20000,
      });
      sources.unshift({ name: doc.file ?? `sweep ${sources.length + 1} (not saved)`, doc, shown: true });
      const hwErr = doc.runs.find((r) => r.hw?.error)?.hw?.error;
      msg.textContent = hwErr ? `Hardware counters unavailable: ${hwErr}` : "";
      refresh();
    } catch (e) {
      msg.textContent = e instanceof Error ? e.message : String(e);
    } finally {
      go.disabled = false;
    }
  };

  // Saved files start unticked except the newest, to keep the charts readable.
  api
    .resultFiles()
    .then(async ({ files }) => {
      for (const name of files.reverse()) sources.push({ name, doc: await api.resultFile(name), shown: sources.length === 0 });
      refresh();
    })
    .catch(() => refresh());
  refresh();
}
