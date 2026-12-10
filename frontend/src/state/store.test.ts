import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, type BuildInfo, type Machine, type OpResponse, type SimResponse, type TreeDump } from "@/api/client";
import { currentEvent, MAX_POINTS, POINTS_STEP, resetStore, useStore } from "./store";

vi.mock("@/api/client", () => ({
  api: { machine: vi.fn(), build: vi.fn(), tree: vi.fn(), op: vi.fn(), simulate: vi.fn() },
}));
const mock = vi.mocked(api);

const tree = (tree_version: number) => ({ tree_version, id: [7, 9] }) as unknown as TreeDump;
const trace = (tree_version: number, ops = 3, requested = ops) =>
  ({
    tree_version,
    requested,
    events: { node: new Array(ops * 4).fill(0), level: Array.from({ length: ops * 4 }, (_, e) => 2 - (e % 4)) },
    ops: Array.from({ length: ops }, (_, i) => ({ first: i * 4, count: 4 })),
  }) as unknown as OpResponse;
const sim = { accesses: 12 } as unknown as SimResponse;

beforeEach(() => {
  vi.resetAllMocks();
  resetStore();
  mock.machine.mockResolvedValue({ distributions: ["clustered", "uniform"] } as unknown as Machine);
  mock.build.mockResolvedValue({ points: 10 } as unknown as BuildInfo);
  mock.tree.mockResolvedValue(tree(1));
  mock.op.mockResolvedValue(trace(1));
  mock.simulate.mockResolvedValue(sim);
});

describe("store", () => {
  it("starts from a point count the slider can show", () => {
    const n = useStore.getState().buildForm.n;
    expect(n % POINTS_STEP).toBe(0);
    expect(n).toBeGreaterThanOrEqual(POINTS_STEP);
    expect(n).toBeLessThanOrEqual(MAX_POINTS);
  });

  it("init loads the machine, then builds, traces and simulates", async () => {
    await useStore.getState().init();
    const s = useStore.getState();
    expect(s.buildForm.dist).toBe("clustered");
    expect(mock.build).toHaveBeenCalledWith({ ...s.buildForm, variant: "tower32", alloc: "arena", seed: 1 });
    expect(mock.op).toHaveBeenCalledWith({
      op: s.opForm.op,
      point: [s.opForm.x, s.opForm.y],
      eps: s.opForm.eps,
      range_frac: s.opForm.range_frac,
    });
    expect(mock.simulate).toHaveBeenCalledWith({ model: "machine" });
    expect(s.nodeRow.get(9)).toBe(1);
    expect(s.trace?.ops.length).toBe(3);
    expect(s.sim).toBe(sim);
    expect([s.status, s.error, s.building, s.running]).toEqual(["", "", false, false]);
  });

  it("always builds tower32 on arena memory with seed 1, whatever the form holds", async () => {
    useStore.getState().setBuildForm({ n: 1500, dist: "clustered" });
    await useStore.getState().buildTree();
    expect(mock.build).toHaveBeenCalledWith(
      expect.objectContaining({ n: 1500, dist: "clustered", variant: "tower32", alloc: "arena", seed: 1 }),
    );
  });

  it("init runs once, and reports an unreachable backend", async () => {
    mock.machine.mockRejectedValue(new Error("Cannot reach the backend."));
    await Promise.all([useStore.getState().init(), useStore.getState().init()]);
    expect(mock.machine).toHaveBeenCalledTimes(1);
    expect(useStore.getState().machineError).toBe("Cannot reach the backend.");
    expect(mock.build).not.toHaveBeenCalled();
  });

  it("refetches the tree only when an operation changed it", async () => {
    await useStore.getState().buildTree();
    expect(mock.tree).toHaveBeenCalledTimes(1);
    await useStore.getState().run();
    expect(mock.tree).toHaveBeenCalledTimes(1);
    mock.op.mockResolvedValue(trace(2));
    mock.tree.mockResolvedValue(tree(2));
    await useStore.getState().run();
    expect(mock.tree).toHaveBeenCalledTimes(2);
    expect(useStore.getState().tree?.tree_version).toBe(2);
  });

  it("a new trace or build resets the selection", async () => {
    await useStore.getState().buildTree();
    useStore.getState().selectOp(2);
    useStore.getState().setStep(1);
    expect(currentEvent(useStore.getState())).toBe(9);
    await useStore.getState().run();
    expect([useStore.getState().selectedOp, useStore.getState().step]).toEqual([0, 0]);
    expect(currentEvent(useStore.getState())).toBe(0);
  });

  it("a build resets the shown level and the selection", async () => {
    await useStore.getState().buildTree();
    useStore.getState().setViewLevel(1);
    useStore.getState().setSelectedRow(1);
    await useStore.getState().buildTree();
    const s = useStore.getState();
    expect([s.viewLevel, s.selectedRow]).toEqual([null, -1]);
  });

  it("showing a level moves Step to the operation's first access on it", async () => {
    await useStore.getState().buildTree();
    useStore.getState().selectOp(1); // levels 2, 1, 0, -1 over its four accesses
    useStore.getState().setViewLevel(0);
    expect([useStore.getState().viewLevel, useStore.getState().step]).toEqual([0, 2]);
    useStore.getState().setViewLevel(5); // never read: Step stays
    expect([useStore.getState().viewLevel, useStore.getState().step]).toEqual([5, 2]);
  });

  it("a new operation opens on its first access, on that node's skip level", async () => {
    mock.tree.mockResolvedValue({ tree_version: 1, id: [7, 9], level: [0, 2] } as unknown as TreeDump);
    const t = trace(1);
    t.events.node = new Array(12).fill(9); // node 9 is row 1, on skip level 2
    mock.op.mockResolvedValue(t);
    await useStore.getState().buildTree();
    expect([useStore.getState().step, useStore.getState().viewLevel]).toEqual([0, 2]);
    useStore.getState().setViewLevel(0);
    useStore.getState().selectOp(1);
    expect([useStore.getState().step, useStore.getState().viewLevel]).toEqual([0, 2]);
  });

  it("a build keeps the chosen side view", async () => {
    await useStore.getState().buildTree();
    useStore.getState().setSideView("list");
    await useStore.getState().buildTree();
    expect(useStore.getState().sideView).toBe("list");
  });

  it("selectOp clamps to the traced operations and opens on the first access", async () => {
    await useStore.getState().buildTree();
    useStore.getState().setStep(2);
    useStore.getState().selectOp(50);
    expect([useStore.getState().selectedOp, useStore.getState().step]).toEqual([2, 0]);
    useStore.getState().selectOp(-4);
    expect(useStore.getState().selectedOp).toBe(0);
  });

  it("reports a truncated trace and request errors", async () => {
    mock.op.mockResolvedValue(trace(1, 3, 10));
    await useStore.getState().buildTree();
    expect(useStore.getState().status).toBe("Trace stopped after 3 of 10 operations (event limit).");
    mock.simulate.mockRejectedValue(new Error("B must be a power of two"));
    await useStore.getState().setSimRequest({ model: "ideal", B: 48, M: 32768 });
    expect(useStore.getState().error).toBe("B must be a power of two");
    mock.build.mockRejectedValue(new Error("n too large"));
    await useStore.getState().buildTree();
    expect([useStore.getState().error, useStore.getState().building]).toEqual(["n too large", false]);
  });
});
