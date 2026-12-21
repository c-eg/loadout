import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import * as ui from "../../../../scripts/capture-screenshots.mjs";

export { expect, ui };
export * as skills from "../../../../src/core/testing/skill-fixtures.ts";
export { gate } from "../../../../src/core/testing/gate.ts";

// Runs in Chromium. Measure the current scroll position before any actionability
// check can scroll a covered control back into view.
function measure(el) {
  const { x, y, width, height } = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  // Chromium can report 3px even when outline-style is none.
  const outline =
    style.outlineStyle === "none" ? 0 : parseFloat(style.outlineWidth);
  const edge =
    outline && Math.max(0, outline + parseFloat(style.outlineOffset));
  const hit = document.elementFromPoint(x + width / 2, y + height / 2);
  const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(p);
    const rect = p.getBoundingClientRect();
    if (overflowX !== "visible") {
      const left = rect.left + p.clientLeft;
      clip.left = Math.max(clip.left, left);
      clip.right = Math.min(clip.right, left + p.clientWidth);
    }
    if (overflowY !== "visible") {
      const top = rect.top + p.clientTop;
      clip.top = Math.max(clip.top, top);
      clip.bottom = Math.min(clip.bottom, top + p.clientHeight);
    }
  }
  const room = Math.min(
    x - clip.left,
    y - clip.top,
    clip.right - x - width,
    clip.bottom - y - height
  );
  return {
    x,
    y,
    width,
    height,
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    focused: document.activeElement === el,
    focusVisible: el.matches(":focus-visible"),
    outline,
    outlineColor: style.outlineColor,
    edge,
    room,
    centerHit: el.contains(hit),
    hit: hit && [hit.localName, ...hit.classList].join("."),
    visible: el.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    }),
  };
}

function overlaps(a, b) {
  return (
    a.x - a.edge < b.x + b.width &&
    a.x + a.width + a.edge > b.x &&
    a.y - a.edge < b.y + b.height &&
    a.y + a.height + a.edge > b.y
  );
}

function checkpoints({ page, capture }, dir, win) {
  let sequence = 0;
  return async function checkpoint(
    label,
    { boxes = {}, focus, ring = focus, pointer, avoid = {}, previous }
  ) {
    await ui.waitForFontsAndFrame(page);
    const window = await win.evaluate((w) => ({
      size: w.getSize(),
      zoom: w.webContents.getZoomFactor() * 100,
    }));
    const viewport = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      dpr: devicePixelRatio,
      dark: matchMedia("(prefers-color-scheme: dark)").matches,
      forcedColors: matchMedia("(forced-colors: active)").matches,
    }));
    const data = {};
    const shifts = {};
    const issues = [];
    for (const [name, locator] of Object.entries(boxes)) {
      const box = await locator.evaluate(measure);
      data[name] = box;
      const prior = previous?.[name];
      if (prior) {
        shifts[name] = {
          x: box.x - prior.x,
          y: box.y - prior.y,
          width: box.width - prior.width,
          height: box.height - prior.height,
        };
      }
      if (!box.visible || !box.width || !box.height)
        issues.push(name + " is hidden");
      if (box.scrollWidth > box.clientWidth + 1)
        issues.push(name + " overflows horizontally");
    }
    const target = focus && (await focus.evaluate(measure));
    const indicator = ring === focus ? target : await ring.evaluate(measure);
    if (target) {
      if (!target.focused || !target.focusVisible)
        issues.push("keyboard focus missing");
      if (
        !indicator.visible ||
        !indicator.outline ||
        indicator.outlineColor === "rgba(0, 0, 0, 0)"
      )
        issues.push("no visible outline");
      if (indicator.room < indicator.edge) issues.push("focus outline clipped");
      if (!indicator.centerHit) issues.push("focus center covered");
    }
    const action =
      pointer === focus ? target : pointer && (await pointer.evaluate(measure));
    if (action && (!action.visible || !action.centerHit || action.room < 0))
      issues.push("pointer target covered or clipped");
    const obstacles = {};
    for (const [name, locator] of Object.entries(avoid)) {
      const box = await locator.evaluate(measure);
      obstacles[name] = box;
      if (!box.visible || !box.width || !box.height)
        issues.push(name + " is hidden");
      if (
        [indicator, action].some((control) => control && overlaps(control, box))
      ) {
        issues.push("control overlaps " + name);
      }
    }

    const file = join(dir, String(++sequence));
    await capture(file + ".png", { fullPage: false });
    if (pointer) {
      try {
        await pointer.click({ trial: true, timeout: 1000 });
      } catch (error) {
        issues.push("trial click failed " + error.message);
      }
    }
    for (const [name, locator] of Object.entries(avoid)) {
      if (!(await locator.isVisible()))
        issues.push(name + " disappeared during check");
    }
    const evidence = {
      label,
      window,
      viewport,
      boxes: data,
      shifts,
      target,
      indicator,
      action,
      obstacles,
      issues,
    };
    await writeFile(file + ".json", JSON.stringify(evidence, null, 2));
    console.log(label, file, viewport, shifts);
    if (issues.length) throw new Error([label, ...issues].join("\n"));
    return data;
  };
}

export async function review(
  {
    width,
    height,
    zoom = 100,
    theme = "light",
    forcedColors = "none",
    scaleFactor,
    setupSandbox,
    signedIn = false,
    isDeviceApproved,
  },
  run
) {
  return ui.withCaptureSession(
    {
      width,
      height,
      zoom,
      theme,
      scaleFactor,
      setupSandbox,
      githubAccount: signedIn ? "signed-in" : "signed-out",
      isDeviceApproved,
      env: { LOADOUT_HEADLESS: "1" },
    },
    async (session) => {
      const { page, app, capture } = session;
      page.setDefaultTimeout(5000);
      const win = await app.browserWindow(page);
      expect(
        await win.evaluate((w) => w.webContents.isOffscreen() && !w.isVisible())
      ).toBe(true);
      expect(
        await app.evaluate(({ app: electron }) => [
          electron.getPath("userData"),
          electron.getPath("sessionData"),
        ])
      ).toEqual([session.userDataDir, session.userDataDir]);
      await page.emulateMedia({ forcedColors, reducedMotion: "reduce" });
      const dir = await mkdtemp(join(tmpdir(), "loadout-ui-review-"));
      console.log("Review evidence", dir, { zoom, theme, forcedColors });

      try {
        return await run({
          ...session,
          checkpoint: checkpoints(session, dir, win),
        });
      } catch (error) {
        await capture(join(dir, "failure.png"), { fullPage: false }).catch(
          console.error
        );
        throw error;
      }
    }
  );
}
