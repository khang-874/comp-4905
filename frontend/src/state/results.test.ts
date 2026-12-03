import { describe, expect, it } from "vitest";
import { unsavedName } from "./results";

describe("unsaved result set names", () => {
  it("uses the run's name, and a number when that name is already listed", () => {
    expect(unsavedName("paper quick", [])).toBe("paper quick (not saved)");
    expect(unsavedName("paper quick", [{ name: "paper quick (not saved)" }])).toBe("paper quick (2, not saved)");
    expect(unsavedName("", [{ name: "a.json" }])).toBe("sweep 2 (not saved)");
  });
});
