import { expect, gate, review, skills, ui } from "./review.mjs";

for (const options of [
  { theme: "light" },
  {
    width: 640,
    height: process.argv.includes("--short") ? 480 : 640,
    zoom: 200,
    theme: "dark",
    forcedColors: "active",
  },
]) {
  await review(options, async ({ page, github, checkpoint }) => {
    github.publish("acme/pdf-tools", { files: skills.pdfToolsFiles });
    const row = await ui.installSkill(page, "acme/pdf-tools", "pdf-tools");
    github.publish("acme/slides", { files: skills.slidesFiles });
    const slides = await ui.installSkill(page, "acme/slides", "slides");
    await expect(slides).toBeVisible();
    await ui.dismissNotifications(page);
    github.publish("acme/pdf-tools", { files: skills.revisedPdfToolsFiles });
    const search = page.getByRole("searchbox");
    const filters = page.getByRole("group", { name: "Library filters" });
    const boxes = { main: page.getByRole("main"), filters, row };
    const checks = { boxes, focus: search, ring: search.locator("..") };
    const pending = gate();
    github.pauseResponsesUntil(pending.waiting);
    let before;
    try {
      await page
        .getByRole("button", { name: "Check for Updates" })
        .press("Enter");
      await expect(
        page.getByRole("button", { name: "Checking…" })
      ).toBeDisabled();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(search).toBeFocused();
      await page.keyboard.type("slides");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("pdf");
      await expect(row).toBeVisible();
      await expect(slides).toBeHidden();
      before = await checkpoint("Checking with new filter", checks);
    } finally {
      pending.release();
    }
    await expect(
      row.getByRole("button", { name: "Update pdf-tools" })
    ).toBeVisible();
    await expect(search).toHaveValue("pdf");
    await expect(slides).toBeHidden();
    const toast = page.getByRole("region", { name: "Notifications" });
    await expect(toast).toBeVisible();
    const after = await checkpoint("Result with notification", {
      ...checks,
      previous: before,
      pointer: search,
      avoid: { toast },
    });
    await expect(toast).toBeVisible();
    expect(
      Math.abs(after.filters.height - before.filters.height)
    ).toBeLessThanOrEqual(1);
  });
}
