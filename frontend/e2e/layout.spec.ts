import { expect, test, type Page } from "@playwright/test";

// The memory-layout comparison in the Memory tab: baseline above tower32, both drawn on canvases.

async function openAndLoad(page: Page) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Memory" }).click();
  await page.getByRole("button", { name: "Load", exact: true }).click();
  await expect(page.getByRole("button", { name: "Load", exact: true })).toBeEnabled({ timeout: 45_000 });
}

// Number of distinct colours on a canvas: zero or one means nothing was drawn.
async function distinctColours(page: Page, index: number) {
  return page
    .getByTestId("layout-canvas")
    .nth(index)
    .evaluate((c: HTMLCanvasElement) => {
      const ctx = c.getContext("2d");
      if (!ctx) return -1;
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < d.length; i += 4 * 7) seen.add((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]);
      return seen.size;
    });
}

test("the layout comparison draws both trees", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await openAndLoad(page);
  const canvases = page.getByTestId("layout-canvas");
  await expect(canvases).toHaveCount(2);
  for (const i of [0, 1]) expect(await distinctColours(page, i)).toBeGreaterThan(3);
  await page.screenshot({ path: "test-results/layout-wide.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("hovering a cache line shows a tooltip", async ({ page }) => {
  await openAndLoad(page);
  const box = (await page.getByTestId("layout-canvas").nth(1).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 2);
  await expect(page.getByText(/^Line 0x[0-9a-f]+ \(\d+ B\)/)).toBeVisible();
  await page.screenshot({ path: "test-results/layout-hover.png" });
});

// tower32 at the default 200 points fits in its panel at the old zoom limit, so scrolling did nothing (2026-12-03).
test("scrolling zooms into the tower32 panel", async ({ page }) => {
  await openAndLoad(page);
  const canvas = page.getByTestId("layout-canvas").nth(1);
  const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const before = await pixels();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -300);
  await expect.poll(pixels).not.toBe(before);
  await page.screenshot({ path: "test-results/layout-zoomed.png" });
});
