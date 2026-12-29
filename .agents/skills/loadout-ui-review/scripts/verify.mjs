import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { review, ui } from "./review.mjs";

// Verify the probes against the same real control before and after each fault.
await review(
  { width: 640, height: 480, zoom: 200, theme: "dark" },
  async ({ page, checkpoint }) => {
    await ui.openLibrary(page);
    const add = page.getByRole("button", { name: "Add Skills" });

    function check(label) {
      return checkpoint(label, {
        boxes: { main: page.getByRole("main") },
        focus: add,
        pointer: add,
      });
    }

    await page.getByRole("combobox", { name: "Show Skills for" }).press("Tab");
    await check("Unobstructed");

    for (const outline of ["none", "2px solid rgb(37 99 235 / 0)"]) {
      const noRing = await page.addStyleTag({
        content: `:focus-visible { outline: ${outline} !important }`,
      });
      await assert.rejects(check("Missing outline"), /no visible outline/);
      await noRing.evaluate((style) => style.remove());
    }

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

await review(
  { width: 640, height: 480, zoom: 150 },
  async ({ page, checkpoint, evidenceDir }) => {
    await ui.openSettings(page);
    const dark = page.getByRole("radio", { name: "Dark" });
    await dark.scrollIntoViewIfNeeded();
    await dark.press("Space");
    await checkpoint("Transparent radio with sibling outline", {
      focus: dark,
      pointer: dark,
      ring: dark.locator("+ span"),
    });

    // The modal escapes main's scroll clip. Only the inner container
    // should clip its button. A fractional width rounds down in clientWidth.
    await page.evaluate(() => {
      const modal = document.createElement("dialog");
      modal.style.cssText =
        "margin:0; top:8px; left:16px; border:0; padding:8px";
      modal.innerHTML = `
        <div style="width:96.375px; overflow:hidden">
          <button style="display:block; width:100%; height:24px; outline:2px solid blue; outline-offset:-2px">Probe</button>
        </div>
        <div id="obstacle" style="position:absolute; top:8px; left:7px; width:2px; height:24px; background:red"></div>`;
      document.querySelector("main").append(modal);
      modal.showModal();
    });
    const button = page.getByRole("button", { name: "Probe" });
    await button.press("ArrowLeft");
    const checks = { boxes: { button }, focus: button, pointer: button };
    const before = await checkpoint("Modal above scroll area", checks);
    assert.ok(before.button.y < (await page.getByRole("main").boundingBox()).y);
    const obstacle = page.locator("#obstacle");
    await assert.rejects(
      checkpoint("Partial overlap", { ...checks, avoid: { obstacle } }),
      /control overlaps obstacle/
    );
    await obstacle.evaluate((el) => el.remove());
    await button.evaluate((el) => {
      el.closest("dialog").style.left = "28px";
    });
    await assert.rejects(
      checkpoint("Expired obstacle", {
        ...checks,
        previous: before,
        avoid: { obstacle },
      }),
      /obstacle disappeared/
    );
    const evidence = JSON.parse(
      await readFile(join(evidenceDir, "4.json"), "utf8")
    );
    assert.equal(evidence.shifts.button.x, 12);
    assert.ok((await stat(join(evidenceDir, "4.png"))).size > 0);
    await button.evaluate((el) => {
      el.style.outlineOffset = "1px";
    });
    await assert.rejects(
      checkpoint("Clipped ring", checks),
      /focus outline clipped/
    );
    await button.evaluate((el) => {
      const modal = el.closest("dialog");
      modal.close();
      modal.parentElement.append(el);
      modal.remove();
      el.style.cssText =
        "position:fixed; z-index:9999; left:24px; top:8px; height:24px; outline:2px solid blue";
    });
    await button.press("ArrowLeft");
    await checkpoint("Fixed control outside main's clip", checks);
  }
);
