// Sidebar: build a tree, run operations, choose the cache model, pick the
// operation and access to inspect. Owns all requests to the backend for the
// Explore tab.

import { api, type RunConfig } from "../api/client";
import { bytes, fieldName, servedLabel } from "../colors";
import { el } from "../dom";
import { emit, on, setTree, state } from "../state/store";

const POW2 = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => 2 ** (lo + i));

function field(label: string, control: HTMLElement): HTMLElement {
  return el("div", { className: "field" }, el("label", { textContent: label }), control);
}

function select(options: (string | [string, string])[], value?: string): HTMLSelectElement {
  const s = el("select");
  for (const o of options) {
    const [v, text] = typeof o === "string" ? [o, o] : o;
    s.append(el("option", { value: v, textContent: text }));
  }
  if (value !== undefined) s.value = value;
  return s;
}

function number(value: number, min: number, max: number, step = 1): HTMLInputElement {
  return el("input", { type: "number", value: String(value), min: String(min), max: String(max), step: String(step) });
}

const status = (text: string) => (document.getElementById("status")!.textContent = text);

export function initControls(root: HTMLElement): void {
  const m = state.machine!;
  const error = el("div", { className: "error" });
  const fail = (e: unknown) => {
    error.textContent = e instanceof Error ? e.message : String(e);
    status("");
  };

  // --- build ---------------------------------------------------------------
  const n = number(20000, 1, 500000);
  const dist = select(m.distributions);
  const alloc = select([
    ["malloc", "malloc (system heap)"],
    ["arena", "arena (allocation order)"],
    ["scatter", "scatter (random placement)"],
  ]);
  const seed = number(1, 0, 1e9);
  const buildBtn = el("button", { className: "primary", textContent: "Build tree" });
  const buildStats = el("div", { className: "stats" });

  // --- operations ----------------------------------------------------------
  const op = select([
    ["locate", "point location"],
    ["insert", "insert"],
    ["erase", "delete"],
    ["range", "approximate range"],
    ["nn", "approximate nearest neighbour"],
  ]);
  const queryMode = select([
    ["uniform", "uniform over the domain"],
    ["data", "at stored points"],
  ]);
  const count = number(200, 1, 100000);
  const eps = number(0.1, 0, 10, 0.05);
  const rangeFrac = number(0.05, 0.0001, 1, 0.01);
  const opSeed = number(1, 0, 1e9);
  const runBtn = el("button", { className: "primary", textContent: "Run operations", disabled: true });

  // --- cache model -----------------------------------------------------------
  const model = select([
    ["machine", `this machine (${m.caches.map((c) => c.name).join(", ")})`],
    ["ideal", "ideal cache (B, M)"],
  ]);
  const B = select(POW2(4, 16).map((v) => [String(v), bytes(v)] as [string, string]), "64");
  const M = select(POW2(8, 30).map((v) => [String(v), bytes(v)] as [string, string]), String(32768));
  const bField = field("Block size B", B);
  const mField = field("Cache size M", M);
  const simStats = el("div", { className: "stats" });

  // --- inspect -----------------------------------------------------------------
  const opIndex = number(0, 0, 0);
  const stepSlider = el("input", { type: "range", min: "-1", max: "0", value: "-1" });
  const stepInfo = el("div", { className: "stats" });

  root.append(
    el("h1", { textContent: "Skip quadtree cache explorer" }),
    el("div", { className: "machine", textContent: `${m.cpu} · ${m.host}` }),
    el("div", {
      className: "machine",
      textContent: m.caches.map((c) => `${c.name} ${bytes(c.size)}`).join(" · ") + (m.caches_detected ? "" : " (not detected, generic values)"),
    }),
    el("h3", { textContent: "1 · Tree" }),
    field("Points", n),
    field("Distribution", dist),
    field("Node placement", alloc),
    field("Seed", seed),
    buildBtn,
    buildStats,
    el("h3", { textContent: "2 · Operations to trace" }),
    field("Operation", op),
    field("Query points", queryMode),
    field("How many", count),
    field("Epsilon", eps),
    field("Range side", rangeFrac),
    field("Seed", opSeed),
    runBtn,
    el("h3", { textContent: "3 · Cache model" }),
    field("Model", model),
    bField,
    mField,
    simStats,
    el("h3", { textContent: "4 · Inspect one operation" }),
    field("Operation #", opIndex),
    field("Step", stepSlider),
    stepInfo,
    error,
  );

  const syncFields = () => {
    const ideal = model.value === "ideal";
    bField.hidden = mField.hidden = !ideal;
    (eps.closest(".field") as HTMLElement).hidden = op.value !== "range" && op.value !== "nn";
    (rangeFrac.closest(".field") as HTMLElement).hidden = op.value !== "range";
    (queryMode.closest(".field") as HTMLElement).hidden = op.value === "insert" || op.value === "erase";
  };
  syncFields();

  async function simulate() {
    if (!state.trace) return;
    state.simRequest = model.value === "ideal" ? { model: "ideal", B: +B.value, M: +M.value } : { model: "machine" };
    state.sim = await api.simulate(state.simRequest);
    emit("sim");
  }

  async function build() {
    error.textContent = "";
    status("Building…");
    buildBtn.disabled = true;
    try {
      state.build = await api.build({ n: +n.value, dist: dist.value, alloc: alloc.value, seed: +seed.value });
      state.trace = null;
      state.sim = null;
      state.selectedOp = 0;
      state.step = -1;
      setTree(await api.tree());
      emit("trace");
      emit("sim");
      runBtn.disabled = false;
      status("");
      await run();
    } catch (e) {
      fail(e);
    } finally {
      buildBtn.disabled = false;
    }
  }

  async function run() {
    error.textContent = "";
    status("Tracing…");
    runBtn.disabled = true;
    try {
      const req: Partial<RunConfig> & { count: number; op_seed: number } = {
        op: op.value,
        query_mode: queryMode.value,
        count: +count.value,
        eps: +eps.value,
        range_frac: +rangeFrac.value,
        op_seed: +opSeed.value,
      };
      const trace = await api.op(req);
      if (trace.tree_version !== state.tree?.tree_version) setTree(await api.tree());
      state.trace = trace;
      state.selectedOp = 0;
      state.step = -1;
      emit("trace");
      await simulate();
      status(
        trace.ops.length < trace.requested
          ? `Trace stopped after ${trace.ops.length} of ${trace.requested} operations (event limit).`
          : "",
      );
    } catch (e) {
      fail(e);
    } finally {
      runBtn.disabled = false;
    }
  }

  buildBtn.onclick = build;
  runBtn.onclick = run;
  op.onchange = syncFields;
  model.onchange = B.onchange = M.onchange = () => {
    syncFields();
    simulate().catch(fail);
  };
  opIndex.oninput = () => {
    const max = (state.trace?.ops.length ?? 1) - 1;
    state.selectedOp = Math.min(Math.max(0, +opIndex.value || 0), max);
    state.step = -1;
    emit("select");
  };
  stepSlider.oninput = () => {
    state.step = +stepSlider.value;
    emit("select");
  };

  on(["tree"], () => {
    const b = state.build;
    if (!b || !state.tree) return;
    buildStats.innerHTML = `<table>
      <tr><td>Distinct points</td><td>${b.points.toLocaleString()}</td></tr>
      <tr><td>Skip levels</td><td>${state.tree.levels}</td></tr>
      <tr><td>Nodes (all levels)</td><td>${state.tree.id.length.toLocaleString()} × ${state.tree.node_bytes} B</td></tr>
      <tr><td>Level-0 depth, mean / max</td><td>${b.mean_depth0.toFixed(1)} / ${b.max_depth0}</td></tr>
    </table>`;
  });

  on(["sim", "trace"], () => {
    const s = state.sim;
    const t = state.trace;
    if (!s || !t) {
      simStats.textContent = "";
      return;
    }
    const ops = Math.max(1, t.ops.length);
    const rows = s.levels
      .map((l, i) => `<tr><td>${l.name} misses / operation</td><td>${(s.misses[i] / ops).toFixed(2)}</td></tr>`)
      .join("");
    simStats.innerHTML = `<table>
      <tr><td>Operations traced</td><td>${t.ops.length.toLocaleString()}</td></tr>
      <tr><td>Accesses / operation</td><td>${(s.accesses / ops).toFixed(1)}</td></tr>
      ${rows}
    </table><div class="note">Cache starts empty, so early operations miss more. The Miss curves tab discards a warm-up.</div>`;
  });

  on(["trace", "sim", "select"], () => {
    const t = state.trace;
    const o = t?.ops[state.selectedOp];
    opIndex.max = String(Math.max(0, (t?.ops.length ?? 1) - 1));
    opIndex.value = String(state.selectedOp);
    if (!t || !o) {
      stepInfo.textContent = "";
      return;
    }
    stepSlider.max = String(o.count - 1);
    stepSlider.value = String(state.step);
    const s = state.sim;
    const outcome =
      o.type === "locate" ? (o.found ? "found" : "not stored")
      : o.type === "range" ? `${o.reported} points reported`
      : o.type === "nn" ? (o.nearest ? `nearest (${o.nearest.map((v) => v.toFixed(4)).join(", ")})` : "empty tree")
      : o.changed ? "tree changed" : "no change";
    let html = `<table>
      <tr><td>Query point</td><td>(${o.point.map((v) => v.toFixed(4)).join(", ")})</td></tr>
      <tr><td>Result</td><td>${outcome}</td></tr>
      <tr><td>Accesses</td><td>${o.count}</td></tr>
      ${s ? `<tr><td>${s.levels[0].name} misses</td><td>${s.op_misses[state.selectedOp]}</td></tr>` : ""}
    </table>`;
    const e = state.step >= 0 ? o.first + state.step : -1;
    if (e >= 0 && state.tree) {
      const row = state.nodeRow.get(t.events.node[e]);
      const offset = row === undefined ? 0 : t.events.addr[e] - state.tree.addr[row];
      const kinds = ["read", "write", "allocate", "free"];
      html += `<table style="margin-top:6px">
        <tr><td>Step ${state.step + 1} of ${o.count}</td><td>${kinds[t.events.access[e]]}</td></tr>
        <tr><td>Node</td><td>#${t.events.node[e]}, skip level ${t.events.level[e]}</td></tr>
        <tr><td>Field</td><td>${row === undefined ? "node no longer exists" : fieldNameOf(offset, t.events.size[e])}</td></tr>
        <tr><td>Address</td><td>0x${t.events.addr[e].toString(16)}</td></tr>
        ${s && s.served[e] !== 255 ? `<tr><td>Served by</td><td>${servedLabel(s.served[e], s.levels)}</td></tr>` : ""}
      </table>`;
    } else {
      html += `<div class="note">Drag Step to walk through this operation one access at a time.</div>`;
    }
    stepInfo.innerHTML = html;
  });

  build();
}

function fieldNameOf(offset: number, size: number): string {
  return fieldName(offset, size, state.tree?.node_bytes ?? 64);
}
