import { expect, test, type Page } from "@playwright/test";

// The Compare with libraries tab: the stepped runner, an upload of a 3D file (checked, kept, run as 3D) and a run on
// generated 3D points. Small sizes, so each run takes a second or two.

async function openRunner(page: Page) {
  await page.goto("/");
  await page.getByRole("tab", { name: "Compare with libraries" }).click();
  await expect(page.getByRole("button", { name: "Run comparison" })).toBeVisible();
}

// The panel's distributions are a checklist: open it and expect `name` ticked.
async function expectDistTicked(page: Page, name: string) {
  await page.getByRole("button", { name: /^Distributions/ }).click();
  await expect(page.getByRole("checkbox", { name, exact: true })).toBeChecked();
  await page.keyboard.press("Escape");
}

// n points on a grid-free spread: distinct rows, `columns` numbers each.
function csv(rows: number, columns: 2 | 3) {
  const lines = ["x,y" + (columns === 3 ? ",z" : "")];
  for (let i = 0; i < rows; i++) {
    const v = [(i * 7919) % 10007, (i * 104729) % 10009, (i * 1299709) % 10037];
    lines.push(v.slice(0, columns).join(","));
  }
  return lines.join("\n") + "\n";
}

// The page picks 100k points by default; a small data set allows less, so choose 1k instead.
async function chooseOneThousand(page: Page) {
  await page.getByRole("button", { name: "Add a point count" }).click();
  await page.getByPlaceholder("e.g. 250000 or 250k").fill("1000");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "100k", exact: true }).click(); // unpress
}

test("an uploaded 3D file is checked, kept and run as 3D", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openRunner(page);
  await page.getByRole("radio", { name: "My data sets" }).click();
  const file = page.locator('input[type="file"]');
  const name = `e2e-${Date.now()}`;

  // a file that mixes 2 and 3 columns is refused, naming the line
  await file.setInputFiles({
    name: `${name}-bad.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from("1,2,3\n4,5,6\n7,8\n"),
  });
  await expect(page.getByText(/line 3/)).toBeVisible();

  // a good one is summarised as 3D
  await file.setInputFiles({ name: `${name}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv(6000, 3)) });
  await expect(page.getByText(/3D, 6k points/)).toBeVisible();
  await expect(page.getByText("PCL gets z = 0")).toHaveCount(0); // a file's dimension is its own: nothing to choose

  await chooseOneThousand(page);
  await page.getByRole("button", { name: "Run comparison" }).click();
  await expect(page.getByRole("button", { name: "Run comparison" })).toBeEnabled({ timeout: 90_000 });
  await expect(page.getByLabel("Time per operation of each structure, per query")).toBeVisible();
  await expectDistTicked(page, `${name}.csv`);
  await page.screenshot({ path: "test-results/kd-3d-file.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("generated 3D points run beside the 2D ones and are named 3D", async ({ page }) => {
  await openRunner(page);
  await page.getByRole("combobox").filter({ hasText: /^2D/ }).click();
  await page.getByRole("option", { name: "3D" }).click();
  await page.getByRole("button", { name: "Add a point count" }).click();
  await page.getByPlaceholder("e.g. 250000 or 250k").fill("2000");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "100k", exact: true }).click();
  await page.getByRole("button", { name: "Run comparison" }).click();
  await expect(page.getByRole("button", { name: "Run comparison" })).toBeEnabled({ timeout: 90_000 });
  await expectDistTicked(page, "uniform 3D");
  await page.screenshot({ path: "test-results/kd-3d-generated.png", fullPage: true });
});

test("a paper figure fills the form", async ({ page }) => {
  await openRunner(page);
  await page.getByRole("combobox").filter({ hasText: "none" }).first().click();
  await page.getByRole("option", { name: /fig\. kdratio/ }).click();

  const pressed = (name: string) => page.getByRole("button", { name, exact: true, pressed: true });
  await expect(pressed("1M")).toHaveCount(1);
  await expect(pressed("100k")).toHaveCount(0);
  await expect(pressed("on")).toHaveCount(1);
  await expect(pressed("off")).toHaveCount(0);
  await expect(pressed("run it too")).toHaveCount(0);
  await expect(page.getByLabel("Name of the run")).toHaveValue("paper kdratio");

  // keep the run small: 2k points instead of 1M (changing the sizes clears the figure choice)
  await page.getByRole("button", { name: "Add a point count" }).click();
  await page.getByPlaceholder("e.g. 250000 or 250k").fill("2000");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "1M", exact: true }).click(); // unpress
  await page.getByRole("button", { name: "Run comparison" }).click();
  await expect(page.getByRole("button", { name: "Run comparison" })).toBeEnabled({ timeout: 90_000 });
  await expect(page.getByLabel("Time per operation of each structure, per query")).toBeVisible();
  for (const list of ["Queries", "Points", "Distributions"])
    await expect(page.getByRole("button", { name: new RegExp(`^${list}`) })).toBeVisible();
  await page.screenshot({ path: "test-results/kd-paper-figure.png", fullPage: true });
});
