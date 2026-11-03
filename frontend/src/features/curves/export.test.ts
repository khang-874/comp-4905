import { describe, expect, it } from "vitest";
import type { ResultDoc } from "@/api/client";
import { exportName } from "./export";

describe("exportName", () => {
  it("matches the name of a file saved by the backend", () => {
    const doc = { machine: { host: "arch" }, created: "2026-11-02T21:05:34" } as unknown as ResultDoc;
    expect(exportName(doc)).toBe("arch-2026-11-02T21-05-34.json");
  });
});
