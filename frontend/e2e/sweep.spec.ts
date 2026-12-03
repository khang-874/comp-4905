import { expect, test } from "@playwright/test";

// The Compare variants tab's run form: three steps, the paper's settings, the estimate, and a small named sweep.

test("the sweep form shows its steps, fills in the paper's settings and runs a named sweep", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Compare variants" }).click();
  for (const title of ["Data", "Trees", "Run"]) await expect(page.getByRole("heading", { name: title })).toBeVisible();

  await page.getByRole("button", { name: "Paper settings (quick)" }).click();
  await expect(page.getByText(/150 runs, about \d+ min on the server/)).toBeVisible();
  await page.screenshot({ path: "test-results/sweep-form-paper.png" });

  // Small: 1,000 points, the baseline, locate, uniform.
  for (const size of ["10k", "30k", "100k"]) await page.getByRole("button", { name: size, exact: true }).click();
  await page.getByRole("button", { name: "1k", exact: true }).click();
  for (const v of ["compact", "compact32", "tower32", "tombstone32"])
    await page.getByRole("button", { name: v, exact: true }).click();
  for (const op of ["insert", "erase", "range", "nn"]) await page.getByRole("button", { name: op, exact: true }).click();
  await page.getByRole("button", { name: "clustered", exact: true }).click();
  await expect(page.getByText(/^1 run, about \d+ s on the server/)).toBeVisible();

  await page.getByLabel("Name of the sweep").fill("e2e sweep");
  await page.getByRole("button", { name: "Run sweep" }).click();
  await expect(page.getByRole("button", { name: "Run sweep" })).toBeEnabled({ timeout: 90_000 });
  await page.getByRole("button", { name: /Result sets/ }).click();
  await expect(page.getByText("e2e sweep (not saved)")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.screenshot({ path: "test-results/sweep-form-ran.png" });
});
