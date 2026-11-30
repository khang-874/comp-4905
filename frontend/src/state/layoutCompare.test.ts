import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, type BuildInfo, type OpResponse, type SimResponse, type TreeDump } from "@/api/client";
import { MAX_POINTS, useLayout } from "./layoutCompare";
import { resetStore, useStore } from "./store";

vi.mock("@/api/client", () => ({
  api: { machine: vi.fn(), build: vi.fn(), tree: vi.fn(), op: vi.fn(), simulate: vi.fn() },
}));
const mock = vi.mocked(api);

beforeEach(() => {
  vi.resetAllMocks();
  resetStore();
  mock.build.mockResolvedValue({ points: 1 } as unknown as BuildInfo);
  mock.tree.mockResolvedValue({ id: [1] } as unknown as TreeDump);
  mock.op.mockResolvedValue({ ops: [], tree_version: 1 } as unknown as OpResponse);
  mock.simulate.mockResolvedValue({ accesses: 1 } as unknown as SimResponse);
});

describe("layout comparison", () => {
  it("builds the baseline, then the variant, with the same points and query", async () => {
    await useLayout.getState().load();
    const s = useLayout.getState();
    expect(s.sides.map((x) => [x.variant, x.alloc])).toEqual([
      ["baseline", "arena"],
      ["tower32", "arena"],
    ]);
    const builds = mock.build.mock.calls.map((c) => c[0]);
    expect(builds[0]).toMatchObject({ variant: "baseline", n: 200, seed: 1 });
    expect(builds[1]).toMatchObject({ variant: "tower32", n: 200, seed: 1, dist: builds[0].dist });
    expect(mock.op.mock.calls.map((c) => c[0].point)).toEqual([
      [0.31, 0.62],
      [0.31, 0.62],
    ]);
    expect(mock.simulate).toHaveBeenCalledTimes(2);
    expect([s.loading, s.error]).toEqual([false, ""]);
  });

  it("never builds more than the cap, however many points the form holds", async () => {
    useLayout.getState().setForm({ n: 20000 });
    await useLayout.getState().load();
    expect(mock.build.mock.calls.map((c) => c[0].n)).toEqual([MAX_POINTS, MAX_POINTS]);
  });

  it("rebuilds the Quadtree tab's tree afterwards only if there was one", async () => {
    await useLayout.getState().load();
    expect(mock.build).toHaveBeenCalledTimes(2);
    await useStore.getState().buildTree();
    mock.build.mockClear();
    await useLayout.getState().load();
    await vi.waitFor(() => expect(mock.build).toHaveBeenCalledTimes(3));
  });

  it("reports an error and keeps the page usable", async () => {
    mock.build.mockRejectedValue(new Error("boom"));
    await useLayout.getState().load();
    expect(useLayout.getState().error).toBe("boom");
    expect(useLayout.getState().loading).toBe(false);
  });
});
