import { expect, test } from "@playwright/test";

// The 3D tree in its own tab: a small octree and the path of one query, drawn with WebGL.

test("the 3D tree loads, reports the query's path and draws something", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await page.getByRole("tab", { name: "Octree" }).click();
  const summary = page.getByTestId("tree3-summary");
  await expect(summary).toContainText(/\d+ nodes on \d+ skip levels/, { timeout: 45_000 });
  await expect(summary).toContainText(/The query read \d+ nodes \(\d+ reads\)/);
  const canvas = page.getByTestId("tree3-canvas");
  await expect(canvas).toBeVisible();
  // A scene with points and cells compresses far worse than a flat background.
  await page.waitForTimeout(500);
  const drawn = await canvas.screenshot({ path: "test-results/tree3d.png" });
  expect(drawn.length).toBeGreaterThan(12_000);
  expect(errors).toEqual([]);
});
