import { expect, test } from "@playwright/test";

// The Compare variants tab's run form: three steps, the paper's settings, the estimate, and a small named sweep.

test("the sweep form shows its steps, fills in a figure's settings and runs a named sweep", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Compare variants" }).click();
  for (const title of ["Data", "Trees", "Run"]) await expect(page.getByRole("heading", { name: title })).toBeVisible();

  // Choose a figure: the form shows its settings and names the run.
  await page.getByRole("combobox").first().click();
  await page.getByRole("option", { name: /^fig\. perlevel \(b\)/ }).click();
  const pressed = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(pressed("100k")).toHaveAttribute("aria-pressed", "true");
  await expect(pressed("baseline")).toHaveAttribute("aria-pressed", "true");
  await expect(pressed("tower32")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Name of the sweep")).toHaveValue("paper perlevel");
  await page.screenshot({ path: "test-results/sweep-form-paper.png" });

  // To stay short: 1,000 points instead of 100,000. The form no longer is the figure's, so the figure and its name go.
  await pressed("100k").click();
  await pressed("1k").click();
  await expect(page.getByLabel("Name of the sweep")).toHaveValue("");
  await expect(page.getByText(/^2 runs, about \d+ s on the server/)).toBeVisible();

  await page.getByLabel("Name of the sweep").fill("e2e sweep");
  await page.getByRole("button", { name: "Run sweep" }).click();
  await expect(page.getByRole("button", { name: "Run sweep" })).toBeEnabled({ timeout: 90_000 });
  await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
  await expect(page.getByText(/e2e sweep \(not saved\)/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Export" })).toBeVisible();
  await page.getByRole("combobox", { name: "View" }).click();
  await expect(page.getByRole("option", { name: "Simulated L1 misses / operation (machine model)" })).toBeVisible();
  // a locate sweep also measures churn, but has no mixed workload
  await expect(page.getByRole("option", { name: "Locate cost as the tree is updated (at one size)" })).toBeVisible();
  await expect(page.getByRole("option", { name: /Updates mixed with range queries/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option").first()).toBeHidden();
  await page.screenshot({ path: "test-results/sweep-form-ran.png" });
});
