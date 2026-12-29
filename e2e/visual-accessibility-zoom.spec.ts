import { expect, test, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import { gate } from "../src/core/testing/gate";
import { pdfToolsFiles } from "../src/core/testing/skill-fixtures";
import {
  dismissNotifications,
  findSkills,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  setTargetEnabled,
  showScreen,
} from "./loadout-ui";
import { expectFocusRing, expectTargetSize } from "./layout";
import { seedClaudeAndCodex } from "./profiles";
import { expectContrast } from "./contrast";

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
    async ({ page, app }) => {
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
      const skip = page.getByRole("button", { name: "Skip", exact: true });
      await expectFocusRing(skip);
      await expectTargetSize(skip);
      await expectContrast(skip);
      await page.keyboard.press("Enter");
      const field = page.getByRole("textbox");
      await expectContentFits(page);
      await expectFocusRing(field);
      // A step starts at its top, however far down the last one was.
      await expect(page.getByText("Step 2 of 2")).toBeInViewport({ ratio: 1 });
      const back = page.getByRole("button", { name: "Back" });
      // Any further down, focusing the question would scroll it into view.
      await page.getByRole("main").evaluate((main) => {
        main.scrollTop = 24;
      });
      await back.press("Enter");
      await expect(page.getByText("Step 1 of 2")).toBeInViewport({ ratio: 1 });
      await skip.press("Enter");
      await expect(field).toBeFocused();
      await expectTargetSize(field);
      await page.keyboard.type("acme/pdf-tools");

      for (const name of ["Back", "Skip", "Find Skills"]) {
        await page.keyboard.press("Tab");
        const button = page.getByRole("button", { name, exact: true });
        await expectFocusRing(button);
        await expectTargetSize(button);
        await expectContrast(button);
      }

      const find = page.getByRole("button", { name: "Find Skills" });
      await expectContrast(find, "border");

      const win = await app.browserWindow(page);
      await win.evaluate((window) => window.webContents.setZoomFactor(5));
      await expect
        .poll(() => page.evaluate(() => innerWidth))
        .toBeLessThanOrEqual(128);
      await expectContentFits(page);

      for (const name of ["Skip", "Back"]) {
        await page.keyboard.press("Shift+Tab");
        await expectFocusRing(page.getByRole("button", { name, exact: true }));
      }

      await page.keyboard.press("Shift+Tab");
      await expectFocusRing(field);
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
      githubConnection: "disconnected",
    },
    async ({ page, gh }) => {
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
      const setUp = alert.getByRole("button", { name: "Set up in Settings" });
      await expectFocusRing(setUp);
      await expectContrast(setUp);
      await gh!.set({ tokens: {} });
      await page.keyboard.press("Space");
      const heading = page.getByRole("heading", { name: "GitHub" });
      await expectFocusRing(heading);
      await expect(heading).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Tab");
      const connect = page.getByRole("button", { name: "Connect GitHub CLI" });
      await expectFocusRing(connect);
      await expectContrast(connect);
      await page.keyboard.press("Enter");
      const again = page.getByRole("button", { name: "Try again" });
      await expectFocusRing(again);
      await page.keyboard.press("Shift+Tab");
      const copy = page.getByRole("button", { name: "Copy command" });
      await expectFocusRing(copy);
      await expectContrast(copy);
      await expectContentFits(page);
    }
  );
});

test("Add Skills, Settings and setting up GitHub CLI reflow at 200% through 500% zoom", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      githubConnection: "disconnected",
    },
    async ({ page, app, gh }) => {
      await gh!.set({ tokens: {} });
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
      function valueRoom() {
        return frequency.evaluate((el) => {
          const style = getComputedStyle(el);
          const width =
            el.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight);

          return width / parseFloat(style.fontSize);
        });
      }

      await openSettings(page);
      await frequency.selectOption({ label: "Every 6 hours" });
      await expect(frequency).toHaveValue("6h");
      const needed = await valueRoom();
      await page.getByRole("button", { name: "Connect GitHub CLI" }).click();
      const steps = page.getByRole("region", { name: "GitHub" });
      await expect(steps).toContainText("isn’t signed in to github.com");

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

        for (const name of ["Copy command", "Try again"]) {
          const button = steps.getByRole("button", { name });
          await button.focus();
          await expect(button).toBeInViewport({ ratio: 1 });
          await button.click({ trial: true });
        }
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
        page.getByRole("button", { name: /^Show: All / }),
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
      githubConnection: "disconnected",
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
