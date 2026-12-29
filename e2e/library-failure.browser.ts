import { expect } from "@playwright/test";
import { test } from "./renderer-fixture";

test("both ways out of a failed Library stay reachable beside a notification", async ({
  page,
}) => {
  // The smallest window at 200% zoom.
  await page.setViewportSize({ width: 320, height: 240 });
  await page.addInitScript(() => {
    Object.assign(window.loadout, {
      getLibraryOverview: () => Promise.reject(new Error("Disk busy.")),
      openDataFolder: () => Promise.reject(new Error("Disk busy.")),
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Open folder" }).click();
  await expect(page.locator(".toast")).toBeVisible();

  for (const name of ["Open folder", "Try again"]) {
    await page
      .getByRole("main")
      .evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page
      .getByRole("button", { name })
      .click({ trial: true, timeout: 1000 });
  }
});

test("a failed Library leaves no gap above setup for a notification", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const { getLibraryOverview } = window.loadout;
    let reads = 0;
    Object.assign(window.loadout, {
      async getLibraryOverview() {
        reads += 1;

        if (reads > 1) {
          throw new Error("Disk busy.");
        }

        const overview = await getLibraryOverview();
        overview.targets[0]!.detected = true;

        return { ...overview, targetSettingsDamaged: true };
      },
      setTargetEnabled: () => Promise.resolve(),
    });
  });
  await page.reload();
  await expect(page.locator(".toast")).toBeVisible();
  await page.getByRole("checkbox").click();
  const failure = page.getByRole("alert").filter({ hasText: "Disk busy." });
  await expect(failure).toBeVisible();
  const above = (await failure.boundingBox())!;
  const setup = (await page.locator(".setup-page").boundingBox())!;
  expect(setup.y - (above.y + above.height)).toBeLessThan(40);
});
