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
    const field = search.locator("..");
    const boxes = { main: page.getByRole("main"), field, row };
    const checks = { boxes, focus: search, ring: field };
    const pending = gate();
    github.pauseResponsesUntil(pending.waiting);
    let before;

    try {
      await ui.openUpdates(page);
      await page.getByRole("button", { name: "Check now" }).press("Enter");
      await expect(
        page.getByRole("button", { name: "Checking…" })
      ).toBeDisabled();
      await ui.openLibrary(page);
      await search.focus();
      await page.keyboard.type("slides");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("pdf");
      await expect(row).toBeVisible();
      await expect(slides).toBeHidden();
      before = await checkpoint("Searching during a check", checks);
    } finally {
      pending.release();
    }

    const toast = page.getByRole("region", { name: "Notifications" });
    await expect(toast).toContainText("1 update available.");
    await expect(search).toHaveValue("pdf");
    await expect(slides).toBeHidden();
    const after = await checkpoint("Result with notification", {
      ...checks,
      previous: before,
      pointer: search,
      avoid: { toast },
    });
    await expect(toast).toBeVisible();
    expect(
      Math.abs(after.field.height - before.field.height)
    ).toBeLessThanOrEqual(1);
  });
}
