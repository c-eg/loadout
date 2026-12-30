import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "@playwright/test";
import * as ui from "../../../../scripts/capture-screenshots.mjs";

export { expect, ui };
export * as skills from "../../../../src/core/testing/skill-fixtures.ts";
export { gate } from "../../../../src/core/testing/gate.ts";

/**
 * Keeps native actions inside this disposable main process, including a quit
 * while an installation is still busy. Never records the clipboard payload.
 */
function isolateDesktop({ clipboard, shell, dialog }) {
  const calls = [];
  clipboard.writeText = () => {
    calls.push({ kind: "writeText" });
  };
  shell.openExternal = async (url) => {
    calls.push({ kind: "openExternal", url });
  };
  shell.openPath = async (path) => {
    calls.push({ kind: "openPath", path });

    return "";
  };
  dialog.showMessageBoxSync = (_window, options) => {
    calls.push({ kind: "showMessageBoxSync", buttons: options.buttons });

    return 1; // "Leave anyway" in src/main/window-guards.ts
  };

  return calls;
}

/**
 * Runs in Chromium. Measures the current scroll position before any
 * actionability check can scroll a covered control back into view.
 */
function measure(el) {
  const { x, y, width, height } = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  // Chromium can report 3px even when outline-style is none.
  let outline =
    style.outlineStyle === "none" ? 0 : parseFloat(style.outlineWidth);

  if (outline) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = style.outlineColor;
    ctx.fillRect(0, 0, 1, 1);

    if (!ctx.getImageData(0, 0, 1, 1).data[3]) {
      outline = 0;
    }
  }

  const edge =
    outline && Math.max(0, outline + parseFloat(style.outlineOffset));
  const hit = document.elementFromPoint(x + width / 2, y + height / 2);
  const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  // Top-layer dialogs escape ancestor overflow. For fixed boxes Chromium
  // reports the containing block as offsetParent, or null for the viewport.
  let node = el;

  while (!node.matches(":modal")) {
    const p =
      getComputedStyle(node).position === "fixed"
        ? node.offsetParent
        : node.parentElement;

    if (!p) {
      break;
    }

    node = p;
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
    hitFocusedControl: hit === document.activeElement,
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

function isHidden(box) {
  return !box.visible || !box.width || !box.height;
}

async function measureBoxes(boxes, previous) {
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

    if (isHidden(box)) {
      issues.push(name + " is hidden");
    }

    if (box.scrollWidth > box.clientWidth + 1) {
      issues.push(name + " overflows horizontally");
    }
  }

  return { data, shifts, issues };
}

function focusIssues(target, indicator) {
  const issues = [];

  if (!target.focused || !target.focusVisible) {
    issues.push("keyboard focus missing");
  }

  if (!indicator.visible || !indicator.outline) {
    issues.push("no visible outline");
  }

  // clientWidth and clientHeight round fractional CSS pixels.
  if (indicator.room + 0.5 < indicator.edge) {
    issues.push("focus outline clipped");
  }

  if (!indicator.centerHit && !indicator.hitFocusedControl) {
    issues.push("focus center covered");
  }

  return issues;
}

async function measureObstacles(avoid, controls) {
  const obstacles = {};
  const issues = [];

  for (const [name, locator] of Object.entries(avoid)) {
    // Timed notifications can expire between the visible marker and this
    // sample. Keep the other measurements and the pre-click screenshot.
    const box = await locator
      .evaluate(measure, undefined, { timeout: 250 })
      .catch((error) => {
        if (error.name !== "TimeoutError") {
          throw error;
        }

        return null;
      });
    obstacles[name] = box;

    if (!box) {
      issues.push(name + " disappeared before measurement");
      continue;
    }

    if (isHidden(box)) {
      issues.push(name + " is hidden");
    }

    if (controls.some((control) => control && overlaps(control, box))) {
      issues.push("control overlaps " + name);
    }
  }

  return { obstacles, issues };
}

function checkpoints({ page, capture }, dir, win) {
  let sequence = 0;

  return async function checkpoint(
    label,
    { boxes = {}, focus, ring = focus, pointer, avoid = {}, previous } = {}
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
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    }));
    const { data, shifts, issues } = await measureBoxes(boxes, previous);

    const target = focus && (await focus.evaluate(measure));
    const indicator = ring === focus ? target : await ring.evaluate(measure);

    if (target) {
      issues.push(...focusIssues(target, indicator));
    }

    const action =
      pointer === focus ? target : pointer && (await pointer.evaluate(measure));

    // Appearance radios take clicks over the visible span at opacity zero.
    if (action && (!action.centerHit || action.room < -0.5)) {
      issues.push("pointer target covered or clipped");
    }

    const { obstacles, issues: obstacleIssues } = await measureObstacles(
      avoid,
      [indicator, action]
    );
    issues.push(...obstacleIssues);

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
      if (obstacles[name] && !(await locator.isVisible())) {
        issues.push(name + " disappeared during check");
      }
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

    if (issues.length) {
      throw new Error([label, ...issues].join("\n"));
    }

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
    connected = false,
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
      githubConnection: "disconnected",
      env: { LOADOUT_HEADLESS: "1" },
    },
    async (session) => {
      const { page, app, capture } = session;
      const calls = await app.evaluateHandle(isolateDesktop);
      page.setDefaultTimeout(5000);
      const win = await app.browserWindow(page);
      expect(
        await win.evaluate((w) => w.webContents.isOffscreen() && !w.isVisible())
      ).toBe(true);
      expect(
        await app.evaluate(({ app: electron }) => [
          electron.getPath("userData"),
          electron.getPath("sessionData"),
          process.getBuiltinModule("node:os").homedir(),
        ])
      ).toEqual([session.userDataDir, session.userDataDir, session.homeDir]);
      await page.emulateMedia({ forcedColors, reducedMotion: "reduce" });
      const dir = await mkdtemp(join(tmpdir(), "loadout-ui-review-"));
      console.log("Review evidence", dir, { zoom, theme, forcedColors });

      try {
        // Even connecting must run with desktop actions intercepted.
        if (connected) {
          await ui.connectGitHubCli(page);
          await ui.openLibrary(page);
        }

        return await run({
          ...session,
          desktopCalls: () => calls.jsonValue(),
          evidenceDir: dir,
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
