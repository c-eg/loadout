import assert from "node:assert/strict";
import { review } from "./review.mjs";

// Verify the probes against the same real control before and after each fault.
await review(
  { width: 640, height: 480, zoom: 200, theme: "dark" },
  async ({ page, checkpoint }) => {
    const add = page.getByRole("button", { name: "Add to Library" });
    const check = (label) =>
      checkpoint(label, {
        boxes: { main: page.getByRole("main") },
        focus: add,
        pointer: add,
      });
    await page.getByRole("button", { name: "Choose AI Tools" }).press("Tab");
    await check("Unobstructed");
    const noRing = await page.addStyleTag({
      content: ":focus-visible { outline-style: none !important }",
    });
    await assert.rejects(check("Missing outline"), /no visible outline/);
    await noRing.evaluate((style) => style.remove());

    const blocker = await page.addStyleTag({
      content: `
        main::after { content: ""; display: block; width: 200vw }
        body::after { content: ""; position: fixed; inset: 0; background: #444; z-index: 9999 }
      `,
    });
    await assert.rejects(check("Blocked and overflowing"), (error) => {
      assert.match(error.message, /main overflows horizontally/);
      assert.match(error.message, /focus center covered/);
      assert.match(error.message, /trial click failed/);
      return true;
    });
    await blocker.evaluate((style) => style.remove());
    await check("Restored");
  }
);
