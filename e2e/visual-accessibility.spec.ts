import { expect, test, type Locator, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import type { FakeGitHub } from "../src/core/testing/fake-github";
import { gate } from "../src/core/testing/gate";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "../src/core/testing/skill-fixtures";
import {
  checkForUpdates,
  dismissNotifications,
  findSkills,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  openTool,
  setTargetEnabled,
  showScreen,
} from "./loadout-ui";
import { expectFocusRing, expectTargetSize } from "./layout";
import { seedClaudeAndCodex } from "./profiles";

// Paint the computed backgrounds from the page up to the control, as it looks
// at the time. Hovering can change what is behind it.
async function expectContrast(
  locator: Locator,
  part: "text" | "placeholder" | "border" | "fill" | "thumb" = "text"
) {
  const { outside, inside, ink } = await locator.evaluate((element, target) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    function paint(color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    }
    function luminance() {
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (c) => {
        const s = c / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return r! * 0.2126 + g! * 0.7152 + b! * 0.0722;
    }
    const layers = [];
    for (let node = element.parentElement; node; node = node.parentElement) {
      layers.push(getComputedStyle(node).backgroundColor);
    }
    layers.toReversed().forEach(paint);
    const style = getComputedStyle(element);
    const surface = luminance();
    paint(style.backgroundColor);
    const fill = luminance();
    if (target === "border" && parseFloat(style.borderTopWidth)) {
      paint(style.borderTopColor);
    } else if (target === "thumb") {
      paint(getComputedStyle(element, "::after").backgroundColor);
    } else if (target === "placeholder") {
      paint(getComputedStyle(element, "::placeholder").color);
    } else if (target === "text") {
      paint(style.color);
    }
    return { outside: surface, inside: fill, ink: luminance() };
  }, part);
  const contrast = (background: number) =>
    (Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05);
  const ratio =
    part === "border"
      ? Math.min(contrast(inside), contrast(outside))
      : contrast(part === "fill" ? outside : inside);
  await expect(locator).toHaveCSS("opacity", "1");
  expect
    .soft(ratio, `${locator} ${part}`)
    .toBeGreaterThanOrEqual(
      part === "text" || part === "placeholder" ? 4.5 : 3
    );
}

async function showUpdate(page: Page, github: FakeGitHub) {
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(page);
  return page.getByRole("button", { name: "Update pdf-tools" });
}

async function expectSwitchContrast(toggle: Locator) {
  await expectContrast(toggle, "fill");
  await expectContrast(toggle, "thumb");
}

async function expectContentFits(page: Page) {
  const overflow = await page
    .locator("main, main :visible")
    .evaluateAll((elements) =>
      elements
        .filter(
          (el) =>
            // Hidden text keeps one pixel.
            el.clientWidth > 1 &&
            el.scrollWidth > el.clientWidth + 1 &&
            !(el instanceof HTMLInputElement)
        )
        .map((el) => [
          el.tagName,
          el.className,
          el.textContent?.trim(),
          el.scrollWidth - el.clientWidth,
        ])
    );
  expect.soft(overflow).toEqual([]);
}

for (const theme of ["light", "dark"]) {
  test(`${theme} controls, selections and Skill Update Check results meet AA contrast`, async () => {
    await withCaptureSession(
      { theme, fakeGitHub: true, setupSandbox: seedClaudeAndCodex },
      async ({ page, github }) => {
        await setTargetEnabled(page, "Claude Code", true);
        const update = await showUpdate(page, github!);
        const nav = page.getByRole("navigation", { name: "Main" });
        await expectContrast(nav.getByRole("button", { name: "Library" }));
        const updates = page
          .getByRole("navigation", { name: "Skills by AI tool" })
          .getByRole("button", { name: /^Updates/ });
        await expectContrast(updates);
        await expectContrast(updates.locator(".side-badge"));
        await expectContrast(updates.locator(".side-badge"), "fill");
        await expectContrast(update, "fill");
        await expectContrast(update);
        await update.hover();
        await expectContrast(update);
        await expectContrast(page.getByText(/^Check again at /).last());

        await openTool(page, "Claude Code");
        const side = page
          .getByRole("navigation", { name: "Skills by AI tool" })
          .getByRole("button");
        for (const place of await side.all()) await expectContrast(place);
        const search = page.getByRole("searchbox");
        await expectContrast(search.locator(".."), "border");
        await expectContrast(search, "placeholder");
        const toggle = page.getByRole("switch", {
          name: "pdf-tools in Claude Code",
        });
        await expectSwitchContrast(toggle);
        // The row the count is in is lighter while hovered.
        const tally = page.getByText("All 1 on", { exact: true });
        await tally.hover({ force: true });
        await expectContrast(tally);
        await toggle.click();
        await expect(toggle).not.toBeChecked();
        await expect(toggle).toBeEnabled();
        await expectSwitchContrast(toggle);
        const group = page.getByRole("button", {
          name: "acme/pdf-tools",
          exact: true,
        });
        await expectContrast(group);
        const band = page.locator(".band", { has: group });
        await group.press("Enter");
        await expect(group).toBeFocused();
        await expect(band).toHaveCSS("outline-style", "solid");
        const filter = page.getByRole("radiogroup", { name: "Show" });
        await expectContrast(filter, "border");
        await expectContrast(filter.getByText(/^All /));
        await expectContrast(filter.getByText(/^Off /));

        await page.getByRole("button", { name: "Add Skills" }).click();
        const source = page.getByRole("textbox", { name: "GitHub repository" });
        await expectContrast(source, "border");
        await expectContrast(source, "placeholder");
        const back = page.getByRole("button", {
          name: "Claude Code",
          exact: true,
        });
        await expectContrast(back, "border");
        await expectContrast(back);
        await back.hover();
        await expectContrast(back);
        await openSettings(page);
        await expectContrast(
          page.getByRole("combobox", { name: "Check for new versions" }),
          "border"
        );
        for (const choices of await page.getByRole("radiogroup").all())
          await expectContrast(choices, "border");
        const switches = page.getByRole("switch");
        await expect(switches).toHaveCount(
          process.platform === "win32" ? 5 : 2
        );
        for (const control of await switches.all())
          await expectSwitchContrast(control);
      }
    );
  });
}

test("High Contrast Mode preserves selections, attention, actions and both switch states", async () => {
  await withCaptureSession(
    { theme: "light", fakeGitHub: true, setupSandbox: seedClaudeAndCodex },
    async ({ page, github }) => {
      await setTargetEnabled(page, "Claude Code", true);
      const update = await showUpdate(page, github!);
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      const nav = page.getByRole("navigation", { name: "Main" });
      const current = nav.getByRole("button", { name: "Library" });
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ forcedColors: "active", colorScheme });
        await expectContrast(current, "fill");
        await expectContrast(current);
        await expectContrast(update);
        await expectContrast(update, "border");
      }
      await openTool(page, "Claude Code");
      const place = page
        .getByRole("navigation", { name: "Skills by AI tool" })
        .getByRole("button", { name: /^Claude Code/ });
      await expect(place).toHaveAttribute("aria-current", "page");
      await expectContrast(place, "fill");
      await expectContrast(place);
      const toggle = page.getByRole("switch", {
        name: "pdf-tools in Claude Code",
      });
      await expectSwitchContrast(toggle);
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      await expect(toggle).toBeEnabled();
      await expectSwitchContrast(toggle);
      const row = libraryRow(page, "pdf-tools");
      await row.getByRole("button").focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(row.getByRole("button")).toBeFocused();
      await expect(row.locator(".skill-open")).toHaveCSS(
        "outline-style",
        "solid"
      );
      await openSettings(page);
      const choice = page
        .getByRole("radiogroup", { name: "Theme" })
        .getByText("Light");
      await expectContrast(choice, "fill");
      await expectContrast(choice);
    }
  );
});

test("first launch stays usable at 200% with visible keyboard focus in forced colours", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      zoom: 200,
      theme: "light",
      fakeGitHub: true,
      setupSandbox: seedClaudeAndCodex,
    },
    async ({ page }) => {
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      const claude = page.getByRole("checkbox", { name: "Claude Code" });
      await expect(claude).toBeVisible();
      await expectContentFits(page);
      await page.getByRole("button", { name: "Loadout" }).press("Tab");
      await expectFocusRing(claude);
      await page.keyboard.press("Tab");
      await expectFocusRing(
        page.getByRole("checkbox", { name: "OpenAI Codex" })
      );
      await page.keyboard.press("Tab");
      const field = page.getByRole("textbox");
      await expectFocusRing(field);
      await expectTargetSize(field);
      await page.keyboard.type("acme/pdf-tools");
      await page.keyboard.press("Tab");
      const find = page.getByRole("button", { name: "Find Skills" });
      await expectFocusRing(find);
      await expectContrast(find);
      await expectContrast(find, "border");
      await page.keyboard.press("Tab");
      const skip = page.getByRole("button", { name: "Skip for now" });
      await expectFocusRing(skip);
      await expectTargetSize(skip);
      await expectContrast(skip);
    }
  );
});

test("AI tools stay reachable beside new Skills at high zoom", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      zoom: 200,
      fakeGitHub: true,
      setupSandbox: seedClaudeAndCodex,
    },
    async ({ page, github, app }) => {
      github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
      await setTargetEnabled(page, "Claude Code", true);
      await setTargetEnabled(page, "OpenAI Codex", true);
      await findSkills(page, "acme/pdf-tools");
      const skill = page.getByRole("checkbox", { name: "pdf-tools" });
      await skill.check();
      await expectContentFits(page);
      await page.emulateMedia({ forcedColors: "active" });
      const win = await app.browserWindow(page);
      for (const zoom of [2, 5]) {
        await win.evaluate(
          (window, factor) => window.webContents.setZoomFactor(factor),
          zoom
        );
        await expect
          .poll(() => page.evaluate(() => innerWidth))
          .toBeLessThanOrEqual(640 / zoom);
        await expectContentFits(page);
        await page
          .getByRole("button", { name: "2 files in pdf-tools" })
          .press("Tab");
        const claude = page.getByRole("checkbox", { name: "Claude Code" });
        await expectFocusRing(claude);
        await page.keyboard.press("Space");
        await expect(claude).toBeChecked({ checked: zoom === 2 });
        await page.keyboard.press("Tab");
        await expectFocusRing(
          page.getByRole("checkbox", { name: "OpenAI Codex" })
        );
        await page.keyboard.press("Tab");
        const add = page.getByRole("button", { name: "Add 1 Skill" });
        await expectFocusRing(add);
        await expectContrast(add);
      }
    }
  );
});

test("keeps download progress visible at maximum zoom", async () => {
  await withCaptureSession(
    { width: 640, height: 480, zoom: 500, fakeGitHub: true },
    async ({ page, github }) => {
      github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
      await findSkills(page, "acme/pdf-tools");
      await page.getByRole("checkbox", { name: "pdf-tools" }).check();
      const add = page.getByRole("button", { name: "Add 1 Skill" });
      await expect(add).toBeEnabled();
      const pending = gate();
      github!.pauseResponsesUntil(pending.waiting);
      try {
        await add.press("Enter");
        const bar = page.getByRole("progressbar", {
          name: "Files downloaded for pdf-tools",
        });
        await bar.scrollIntoViewIfNeeded();
        await expect(bar).toBeInViewport({ ratio: 1 });
        await expectContentFits(page);
      } finally {
        pending.release();
      }
      await expect(libraryRow(page, "pdf-tools")).toBeVisible();
    }
  );
});

test("a repository Loadout can't see stays keyboard accessible at 200% in forced colours", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      zoom: 200,
      theme: "light",
      githubAccount: "signed-out",
      isDeviceApproved: () => false,
    },
    async ({ page }) => {
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      const repository = `acme/${"long-name-".repeat(9)}missing`;
      await findSkills(page, repository);
      const alert = page.getByRole("alert");
      await expect(alert).toContainText(repository);
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await expectFocusRing(input);
      await expectContentFits(page);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const signIn = alert.getByRole("button", { name: "Sign in to GitHub" });
      await expectFocusRing(signIn);
      await expectContrast(signIn);
      await page.keyboard.press("Space");
      const dialog = page.getByRole("dialog", { name: "Sign in to GitHub" });
      const copy = dialog.getByRole("button", {
        name: "Copy code and open GitHub",
      });
      await expectFocusRing(copy);
      await expectContrast(copy);
      await page.keyboard.press("Tab");
      const cancel = dialog.getByRole("button", { name: "Cancel" });
      await expectFocusRing(cancel);
      await page.keyboard.press("Enter");
      await expect(signIn).toBeFocused();
    }
  );
});

test("Add Skills, sign-in and Settings reflow at 200% through 500% zoom", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      githubAccount: "signed-out",
      isDeviceApproved: () => false,
    },
    async ({ page, app }) => {
      await openLibrary(page);
      await page.getByRole("button", { name: "Add Skills" }).click();
      await page
        .getByRole("textbox", { name: "GitHub repository" })
        .fill("acme/pdf-tools");
      const win = await app.browserWindow(page);
      const frequency = page.getByRole("combobox", {
        name: "Check for new versions",
      });
      // Native selects can clip their value without reporting scroll overflow.
      // Text and arrow both follow the font size, so compare room for it.
      const valueRoom = () =>
        frequency.evaluate((el) => {
          const style = getComputedStyle(el);
          const width =
            el.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight);
          return width / parseFloat(style.fontSize);
        });
      await openSettings(page);
      await frequency.selectOption({ label: "Every 6 hours" });
      await expect(frequency).toHaveValue("6h");
      const needed = await valueRoom();
      for (const factor of [2, 3, 4, 5]) {
        await win.evaluate(
          (window, zoom) => window.webContents.setZoomFactor(zoom),
          factor
        );
        await expect
          .poll(() => page.evaluate(() => innerWidth))
          .toBeLessThanOrEqual(Math.ceil(640 / factor));
        await showScreen(page, "Library");
        await expectContentFits(page);
        await openSettings(page);
        await expectContentFits(page);
        expect.soft(await valueRoom()).toBeGreaterThanOrEqual(needed - 0.2);
        await page.getByRole("button", { name: "Sign in with GitHub" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toContainText("WDJB-MJHT");
        expect(
          await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)
        ).toBeLessThanOrEqual(1);
        for (const name of ["Copy code and open GitHub", "Cancel"]) {
          const button = dialog.getByRole("button", { name });
          await button.focus();
          await expect(button).toBeInViewport({ ratio: 1 });
          await button.click({ trial: true });
        }
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
      }
    }
  );
});

test("long searches wrap and clear by keyboard at 200% in forced colours", async () => {
  await withCaptureSession(
    { width: 640, height: 480, zoom: 200, fakeGitHub: true },
    async ({ page, github }) => {
      github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
      const row = await installSkill(page, "acme/pdf-tools", "pdf-tools");
      await dismissNotifications(page);
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      const search = page.getByRole("searchbox");
      const query = "Xyz".repeat(60);
      await search.fill(query);
      await expect(
        page.getByRole("heading", { name: `No Skills match “${query}”` })
      ).toBeVisible();
      await expect(search).toBeFocused();
      await expect(search.locator("..")).toHaveCSS("outline-style", "solid");
      await expectTargetSize(search);
      await expectContentFits(page);
      const clear = page.getByRole("button", { name: "Clear search" });
      for (const control of [
        clear.first(),
        page.getByRole("button", { name: "Add Skills" }),
        page.getByRole("radio", { name: /^All / }),
        clear.last(),
      ]) {
        await page.keyboard.press("Tab");
        await expectFocusRing(control);
        await expectTargetSize(control);
      }
      await expectContrast(clear.last());
      await page.keyboard.press("Enter");
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("");
      await expect(row).toBeVisible();
    }
  );
});

test("update preferences wrap and keep keyboard focus in forced colours at 200% zoom", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      zoom: 200,
      theme: "light",
      githubAccount: "signed-out",
    },
    async ({ page }) => {
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      await openSettings(page);
      await expectContentFits(page);
      const updates = page.getByRole("region", { name: "Skill updates" });
      const frequency = updates.getByRole("combobox", {
        name: "Check for new versions",
      });
      await expectTargetSize(frequency);
      await page.getByRole("heading", { name: "Skill updates" }).click();
      await page.keyboard.press("Tab");
      await expectFocusRing(frequency);
      await page.keyboard.press("ArrowDown");
      await expect(frequency).toHaveValue("6h");
      await expectFocusRing(frequency);
      await page.keyboard.press("Tab");
      const ask = updates.getByRole("radio", { name: "Let me choose" });
      await expect(ask).toBeFocused();
      await expect(ask.locator("+ span")).toHaveCSS("outline-style", "solid");
      await page.keyboard.press("ArrowRight");
      const install = updates.getByRole("radio", { name: "Install it" });
      await expect(install).toBeChecked();
      await expect(install).toBeFocused();
      await expectContrast(install.locator("+ span"));
      await expectContrast(install.locator("+ span"), "fill");
      const zoom = page.getByRole("group", { name: "Zoom" });
      await page.getByRole("radio", { name: "Light" }).press("Tab");
      for (const name of ["Zoom out", "Zoom in", "Reset zoom"]) {
        const button = zoom.getByRole("button", { name });
        await expectTargetSize(button);
        await expectFocusRing(button);
        await page.keyboard.press("Tab");
      }
    }
  );
});
