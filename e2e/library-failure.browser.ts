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
