import { expect, test } from "@playwright/test";

// The 3D tree on the Explore tab: a small octree and the path of one query, drawn with WebGL.

test("the 3D tree loads, reports the query's path and draws something", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("/");
  await page.getByRole("button", { name: "Show 3D tree" }).click();
  const summary = page.getByTestId("tree3-summary");
  await expect(summary).toContainText(/tower32: \d+ nodes of 64 bytes/, { timeout: 45_000 });
  await expect(summary).toContainText(/The query read \d+ nodes \(\d+ reads\) in \d+ cache lines/);
  const canvas = page.getByTestId("tree3-canvas");
  await expect(canvas).toBeVisible();
  // A scene with points and cells compresses far worse than a flat background.
  await page.waitForTimeout(500);
  const drawn = await canvas.screenshot({ path: "test-results/tree3d.png" });
  expect(drawn.length).toBeGreaterThan(12_000);
  expect(errors).toEqual([]);
});

test("the baseline reads more cache lines than tower32 for the same query", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show 3D tree" }).click();
  const summary = page.getByTestId("tree3-summary");
  await expect(summary).toContainText("tower32:", { timeout: 45_000 });
  const lines = async () => Number((await summary.innerText()).match(/in (\d+) cache lines/)![1]);
  const tower = await lines();
  await page.getByRole("combobox").filter({ hasText: "tower32" }).click();
  await page.getByRole("option", { name: "baseline" }).click();
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(summary).toContainText("baseline:", { timeout: 45_000 });
  expect(await lines()).toBeGreaterThan(tower); // 104-byte nodes against 64-byte ones, the same query
});
