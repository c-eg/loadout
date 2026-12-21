import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import type { FakeGitHub } from "../src/core/testing/fake-github";
import { gate } from "../src/core/testing/gate";
import {
  collectionFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import {
  checkForUpdates,
  dismissNotifications,
  installSkill,
  installSkills,
  libraryRow,
  openLibrary,
  openSettings,
  openTargets,
  regainFocus,
  setTargetEnabled,
  showScreen,
  waitForFontsAndFrame,
} from "./loadout-ui";
import { modifyPdfTools, seedClaudeAndCodex } from "./profiles";

// Paint the computed backgrounds from the page up to the control. In particular,
// the translucent Update button changes color when the row is hovered.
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
  const row = await installSkill(page, "acme/pdf-tools", "pdf-tools");
  github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(page);
  const update = row.getByRole("button", { name: "Update pdf-tools" });
  await expect(update).toHaveAccessibleDescription("Update available");
  return { row, update };
}

async function expectSwitchContrast(toggle: Locator) {
  await expectContrast(toggle, "fill");
  await expectContrast(toggle, "thumb");
}

for (const theme of ["light", "dark"]) {
  test(`${theme} repository notices stay distinct and readable at 200% zoom`, async () => {
    await withCaptureSession(
      {
        width: 640,
        height: 480,
        zoom: 200,
        theme,
        fakeGitHub: true,
        async setupSandbox({ homeDir }: { homeDir: string }) {
          await mkdir(join(homeDir, ".claude"));
        },
      },
      async ({ page, github, homeDir }) => {
        await setTargetEnabled(page, "Claude Code", true);
        await showUpdate(page, github!);
        await dismissNotifications(page);
        await modifyPdfTools(join(homeDir, ".claude", "skills"));
        await regainFocus(page);
        const group = page.getByRole("button", {
          name: "acme/pdf-tools 1 Skill 1 update 1 needs attention",
        });
        await expect(group).toBeVisible();
        const update = group.getByText("1 update", { exact: true });
        const attention = group.getByText("1 needs attention", { exact: true });
        await expectContrast(update);
        await expectContrast(attention);
        const updateColor = await update.evaluate(
          (el) => getComputedStyle(el).color
        );
        await expect(attention).not.toHaveCSS("color", updateColor);
        const expandedHeight = (await group.boundingBox())!.height;
        await group.press("Enter");
        await expect(group).toHaveAttribute("aria-expanded", "false");
        expect((await group.boundingBox())!.height).toBeCloseTo(expandedHeight);
        for (const area of [page.getByRole("main"), group]) {
          expect(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth)
          ).toBeLessThanOrEqual(1);
        }
      }
    );
  });

  test(`${theme} controls, selections and Skill Update Check results meet AA contrast`, async () => {
    await withCaptureSession(
      { theme, fakeGitHub: true },
      async ({ page, github }) => {
        const { update } = await showUpdate(page, github!);
        const filters = page.getByRole("group", { name: "Library filters" });
        await expectContrast(
          page.getByRole("navigation").getByRole("button", { name: "Library" })
        );
        await expectContrast(filters.getByRole("button", { pressed: true }));
        await expectContrast(
          filters.getByRole("button", { pressed: false }).first(),
          "border"
        );
        await expectContrast(
          filters.getByRole("combobox", { name: "Filter by AI tool" }),
          "border"
        );
        const search = filters.getByRole("searchbox");
        await expectContrast(search.locator(".."), "border");
        await expectContrast(search, "placeholder");
        await expectContrast(
          page.getByRole("button", { name: "Update All" }),
          "border"
        );
        await expectContrast(update);
        await expectContrast(update, "border");
        await update.hover();
        await expectContrast(update);
        await expectContrast(update, "border");
        await expectContrast(
          page.getByRole("button", { name: /^Check again at/ })
        );
        const group = page.getByRole("button", { name: /^acme\/pdf-tools/ });
        const label = group.getByText("acme/pdf-tools", { exact: true });
        async function headerLayout() {
          const header = (await group.boundingBox())!;
          const text = (await label.boundingBox())!;
          return { height: header.height, labelTop: text.y - header.y };
        }
        const expanded = await headerLayout();
        await expectContrast(group, "border");
        const resting = await group.evaluate((el) => {
          const style = getComputedStyle(el);
          return { border: style.borderTopColor, fill: style.backgroundColor };
        });
        await group.hover();
        await expect(group).toHaveCSS("background-color", resting.fill);
        await expect(group).not.toHaveCSS("border-top-color", resting.border);
        await expectContrast(group, "border");
        await update.hover();
        await group.press("Enter");
        await expect(group).toHaveAttribute("aria-expanded", "false");
        await expectFocusRing(group);
        await expect(group).toHaveCSS("outline-style", "solid");
        await expect(group).toHaveCSS("outline-width", "2px");
        expect(await headerLayout()).toEqual(expanded);
        await expectContrast(group, "border");
        await group.press("Space");
        await expectFocusRing(group);
        const ringBottom = await group.evaluate((el) => {
          const style = getComputedStyle(el);
          return (
            el.getBoundingClientRect().bottom +
            parseFloat(style.outlineOffset) +
            parseFloat(style.outlineWidth)
          );
        });
        const list = page.getByRole("list", { name: "acme/pdf-tools" });
        expect(ringBottom).toBeLessThan((await list.boundingBox())!.y);

        await page.getByRole("button", { name: "Add Skill" }).click();
        const source = page.getByRole("textbox", { name: "GitHub repository" });
        await expectContrast(source, "border");
        await expectContrast(source, "placeholder");
        await openSettings(page);
        await expectContrast(
          page.getByRole("combobox", { name: "Update check frequency" }),
          "border"
        );
        await expectContrast(page.getByRole("radiogroup"), "border");
        const switches = page.getByRole("switch", { checked: false });
        await expect(switches).toHaveCount(
          process.platform === "win32" ? 4 : 1
        );
        for (const toggle of await switches.all())
          await expectSwitchContrast(toggle);
      }
    );
  });
}

test("expanding a script warning keeps Add Skills on a single scrollbar", async () => {
  await withCaptureSession(
    { width: 640, height: 480, fakeGitHub: true },
    async ({ page, github }) => {
      github!.publish("acme/tools", {
        files: {
          ...collectionFiles(["alpha", "beta", "delta", "gamma", "omega"]),
          "alpha/scripts/collect.py": "# example",
          "omega/scripts/format.sh": "# example",
        },
      });
      await page.getByRole("button", { name: "Add to Library" }).click();
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await input.fill("acme/tools");
      await input.press("Enter");
      const scripts = page
        .locator("summary")
        .filter({ hasText: "AI tools may run" });
      await expect(scripts).toHaveCount(2);
      await scripts.first().press("Enter");
      await expect(
        page
          .getByText("scripts/collect.py", { exact: true })
          .filter({ visible: true })
      ).toBeVisible();
      const main = page.getByRole("main");
      expect(
        await main.evaluate((el) => el.scrollHeight > el.clientHeight)
      ).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollHeight - innerHeight
        )
      ).toBe(0);
    }
  );
});

test("a new completion notification keeps the focused Skill above the footer", async () => {
  await withCaptureSession(
    { width: 640, height: 480, fakeGitHub: true },
    async ({ page, github }) => {
      const { treeSha } = github!.publish("acme/pdf-tools", {
        files: pdfToolsFiles,
      });
      github!.publish("acme/tools", {
        files: collectionFiles(["one", "two", "three", "four", "five", "six"]),
      });
      const add = page.getByRole("button", { name: "Add to Library" });
      await add.click();
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await input.fill("acme/pdf-tools");
      await input.press("Enter");
      await page.getByRole("button", { name: "Review installation" }).click();
      await expect(add).toBeEnabled();
      const pending = gate();
      const choice = page.getByRole("checkbox", { name: "one" });
      try {
        github!.pauseResponsesUntil(pending.waiting, treeSha);
        await add.press("Enter");
        await page
          .getByRole("button", { name: "Add Skill", exact: true })
          .click();
        await input.fill("acme/tools");
        await input.press("Enter");
        await page
          .getByRole("checkbox", { name: "Select all Skills" })
          .press("Space");
        await choice.press("Space");
        await choice.evaluate((el) => el.scrollIntoView({ block: "end" }));
        await expect(
          page.getByRole("region", { name: "Notifications" })
        ).toBeHidden();
      } finally {
        pending.release();
      }
      const toast = page.getByRole("region", { name: "Notifications" });
      await expect(toast).toBeVisible();
      await waitForFontsAndFrame(page);
      await expect(choice).toBeFocused();
      expect(
        await choice.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return (
            document.elementFromPoint(x + width / 2, y + height / 2) === el
          );
        })
      ).toBe(true);
      await expect(toast).toBeVisible();
    }
  );
});

test("the sticky Review installation action sits just above a completion notification", async () => {
  await withCaptureSession(
    { width: 640, height: 480, fakeGitHub: true },
    async ({ page, github }) => {
      github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
      github!.publish("acme/tools", {
        files: collectionFiles(["one", "two", "three", "four", "five", "six"]),
      });
      await installSkill(page, "acme/pdf-tools", "pdf-tools");
      await page.getByRole("button", { name: "Add Skill" }).click();
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await input.fill("acme/tools");
      await input.press("Enter");
      await page
        .getByRole("checkbox", { name: "Select all Skills" })
        .press("Space");

      const action = page.getByRole("button", { name: "Review installation" });
      const toast = page.getByRole("region", { name: "Notifications" });
      await expect(action).toBeInViewport({ ratio: 1 });
      await toast.hover();
      const notice = (await toast.boundingBox())!;
      const pinned = (await action.boundingBox())!;
      expect(pinned.y + pinned.height).toBeLessThanOrEqual(notice.y);
      await action.click({ trial: true });
      await dismissNotifications(page);
      // The footer moves by exactly the space the notification occupied.
      const room = (await page.evaluate(() => innerHeight)) - notice.y;
      await expect
        .poll(async () => (await action.boundingBox())!.y)
        .toBeCloseTo(pinned.y + room, 0);
    }
  );
});

test("AI tool toggles precede the Skill preview and remain usable at high zoom", async () => {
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
      await setTargetEnabled(page, "OpenAI Codex", true);
      await openLibrary(page);
      await page.getByRole("button", { name: "Add your first Skill" }).click();
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await input.fill("acme/pdf-tools");
      await input.press("Enter");
      const panel = page.getByRole("group", { name: "Install copies in" });
      const preview = page.getByRole("region", { name: "pdf-tools" });
      const review = page.getByRole("button", { name: "Review installation" });
      async function checkLayout(firstTarget: string) {
        const first = panel.getByRole("checkbox", { name: firstTarget });
        await expect(first).toBeVisible();
        const box = (await panel.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(
          (await preview.boundingBox())!.y
        );
        await expectContentFits(page);
      }
      await checkLayout("OpenAI Codex");
      await page.emulateMedia({ forcedColors: "active" });
      await review.press("Shift+Tab");
      const codex = panel.getByRole("checkbox", { name: "OpenAI Codex" });
      await expectFocusRing(codex);
      await expect(codex).toHaveCSS(
        "outline-color",
        await panel.evaluate((el) => getComputedStyle(el).color)
      );
      await setTargetEnabled(page, "Claude Code", true);
      await showScreen(page, "Library");
      await checkLayout("Claude Code");
      const claude = panel.getByRole("checkbox", { name: "Claude Code" });
      await expect(claude).not.toBeChecked();
      await expect(codex).toBeChecked();
      await codex.press("Space");
      await expectFocusRing(codex);
      await expect(review).toBeEnabled();

      const win = await app.browserWindow(page);
      await win.evaluate((window) => window.webContents.setZoomFactor(5));
      await expect
        .poll(() => page.evaluate(() => innerWidth))
        .toBeLessThanOrEqual(128);
      await expectContentFits(page);
      await codex.press("Shift+Tab");
      await expectFocusRing(claude);
      await page.keyboard.press("Tab");
      await expectFocusRing(codex);
      await page.keyboard.press("Tab");
      await expectFocusRing(review);
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("heading", { name: "Save to your Library" })
      ).toBeFocused();
      await expectContentFits(page);
    }
  );
});

test("first Skill choices stack below their explanations at 200% with visible keyboard focus in forced colours", async () => {
  await withCaptureSession(
    { width: 640, height: 480, zoom: 200, theme: "light", fakeGitHub: true },
    async ({ page, github }) => {
      github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      const choose = page.getByRole("button", { name: "Choose AI Tools" });
      const add = page.getByRole("button", { name: "Add to Library" });
      async function checkChoice(button: Locator, explanation: Locator) {
        await expectFocusRing(button);
        await expectTargetSize(button);
        await expectContrast(button);
        await expectContrast(button, "border");
        const copy = (await explanation.boundingBox())!;
        const action = (await button.boundingBox())!;
        expect(action.y).toBeGreaterThan(copy.y + copy.height);
        expect(action.x).toBeCloseTo(copy.x);
        expect(action.width).toBeCloseTo(copy.width);
        expect(copy.height).toBeLessThanOrEqual(3 * 24);
        await button.click({ trial: true });
      }
      await expect(choose).toBeVisible();
      await expectContentFits(page);
      await page.getByRole("button", { name: "Menu" }).press("Tab");
      await checkChoice(
        choose,
        page.getByText("Choose where Loadout should manage")
      );
      await page.keyboard.press("Tab");
      await checkChoice(add, page.getByText("Save a Skill from GitHub"));
      await page.keyboard.press("Enter");
      await page
        .getByRole("textbox", { name: "GitHub repository" })
        .fill("acme/pdf-tools");
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("heading", { name: "Choose Skills and AI tools" })
      ).toBeFocused();
      await expectContentFits(page);
      const step = page.locator('[aria-current="step"]');
      await expect(step).toContainText("Select");
      const badge = step.locator('[aria-hidden="true"]');
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ forcedColors: "active", colorScheme });
        await expect(step).toHaveCSS(
          "color",
          await page
            .getByRole("main")
            .evaluate((el) => getComputedStyle(el).color)
        );
        await expectContrast(badge, "fill");
        await expectContrast(badge);
      }
      await page.keyboard.press("Tab");
      await checkChoice(
        choose,
        page.getByText("Loadout isn’t managing Skills for any AI tools")
      );
      await page.keyboard.press("Tab");
      const review = page.getByRole("button", { name: "Review installation" });
      await expectFocusRing(review);
      await expectContrast(review);
      await page.keyboard.press("Enter");
      await expectContentFits(page);
      await page.getByRole("button", { name: "Back" }).press("Tab");
      await expectFocusRing(add);
      await expectContrast(add);
    }
  );
});

test("keeps download progress and keyboard focus visible at maximum zoom", async () => {
  await withCaptureSession(
    { width: 640, height: 480, zoom: 500, fakeGitHub: true },
    async ({ page, github }) => {
      github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
      const add = page.getByRole("button", { name: "Add to Library" });
      await add.click();
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await input.fill("acme/pdf-tools");
      await input.press("Enter");
      await page.getByRole("button", { name: "Review installation" }).click();
      await expect(add).toBeEnabled();
      const pending = gate();
      github!.pauseResponsesUntil(pending.waiting);
      try {
        await add.press("Enter");
        const bar = page.getByRole("progressbar", {
          name: "Files downloaded for pdf-tools",
        });
        await expect(bar).toBeInViewport({ ratio: 1 });
        await expectFocusRing(
          page.getByRole("listitem", { name: "Installing pdf-tools" })
        );
      } finally {
        pending.release();
      }
      await expect(libraryRow(page, "pdf-tools")).toBeVisible();
    }
  );
});

test("High Contrast Mode preserves selections, attention, Library actions and both switch states", async () => {
  await withCaptureSession(
    { theme: "light", fakeGitHub: true },
    async ({ page, github }) => {
      const { update } = await showUpdate(page, github!);
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      const current = page
        .getByRole("navigation")
        .getByRole("button", { name: "Library" });
      const selected = page.getByRole("button", { pressed: true });
      const dot = current.locator("span:visible");
      await expectContrast(current, "fill");
      await expectContrast(current);
      await expectContrast(dot, "fill");
      await expectContrast(selected, "fill");
      await expectContrast(selected);
      const add = page.getByRole("button", { name: "Add Skill" });
      const group = page.getByRole("button", { name: /^acme\/pdf-tools/ });
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ forcedColors: "active", colorScheme });
        await group.press("Enter");
        await expectFocusRing(group);
        await expectContrast(group);
        await expect(group).toHaveAccessibleName(
          "acme/pdf-tools 1 Skill 1 update"
        );
        await group.press("Space");
        await expect(update).toBeVisible();
        for (const action of [update, add]) {
          await expectContrast(action);
          await expectContrast(action, "border");
        }
      }
      await page.getByRole("button", { name: "Update All" }).press("Tab");
      await expectFocusRing(add);
      await openSettings(page);
      const choice = page.getByRole("radiogroup").getByText("Light");
      await expectContrast(choice, "fill");
      await expectContrast(choice);
      const toggle = page.getByRole("switch", { name: "Auto-apply updates" });
      await expectSwitchContrast(toggle);
      await toggle.click();
      await expect(toggle).toBeChecked();
      await expect(toggle).toBeEnabled();
      await expectSwitchContrast(toggle);
    }
  );
});

async function expectContentFits(page: Page) {
  const overflow = await page
    .locator("main, main :visible")
    .evaluateAll((elements) =>
      elements
        .filter(
          (el) =>
            el.clientWidth &&
            el.scrollWidth > el.clientWidth + 1 &&
            !(el instanceof HTMLInputElement)
        )
        .map((el) => [
          el.tagName,
          el.className,
          el.scrollWidth - el.clientWidth,
        ])
    );
  expect.soft(overflow).toEqual([]);
}

test("failed GitHub lookup stays keyboard accessible at 200% in forced colours", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      zoom: 200,
      theme: "light",
      githubAccount: "signed-out",
      isDeviceApproved: () => false,
    },
    async ({ page, github }) => {
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      const add = page.getByRole("button", {
        name: /^(Add your first Skill|Add to Library)$/,
      });
      await expectContrast(add);
      await add.press("Enter");
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await expect(input).toBeFocused();
      const repo = `acme/${"long-name-".repeat(9)}missing`;
      await input.fill(repo);
      await page.keyboard.press("Tab");
      const find = page.getByRole("button", { name: "Find Skill" });
      await expect(find).toBeFocused();
      const pending = gate();
      github!.pauseResponsesUntil(pending.waiting);
      try {
        await page.keyboard.press("Enter");
        await expect(find).toHaveAttribute("aria-disabled", "true");
        await expect(find).toBeFocused();
      } finally {
        pending.release();
      }
      const alert = page.getByRole("alert");
      await expect(alert).toContainText(repo);
      await expectFocusRing(input);
      for (const row of [page.getByRole("main"), alert])
        expect(
          await row.evaluate((el) => el.scrollWidth - el.clientWidth)
        ).toBeLessThanOrEqual(1);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      const route = alert.getByRole("button", {
        name: /sign in through Settings/i,
      });
      await expectFocusRing(route);
      await expectTargetSize(route);
      await expectContrast(route);
      await route.click({ trial: true });
      await page.keyboard.press("Shift+Tab");
      await expect(find).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");
      await expect(page.getByRole("heading", { name: "GitHub" })).toBeFocused();
      await expect(
        page.getByRole("button", { name: "Copy code" })
      ).toBeVisible();
    }
  );
});

test("Add Skill and Settings reflow at 200% through 500% zoom", async () => {
  await withCaptureSession(
    { width: 640, height: 480, githubAccount: "signed-out" },
    async ({ page, app }) => {
      await page.getByRole("button", { name: "Add to Library" }).click();
      const input = page.getByRole("textbox", { name: "GitHub repository" });
      await input.fill("acme/pdf-tools");
      const find = page.getByRole("button", { name: "Find Skill" });
      const win = await app.browserWindow(page);
      const frequency = page.getByRole("combobox", {
        name: "Update check frequency",
      });
      // Native selects can clip their value without reporting scroll overflow.
      const valueWidth = () =>
        frequency.evaluate((el) => {
          const style = getComputedStyle(el);
          return (
            el.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight)
          );
        });
      await openSettings(page);
      await frequency.selectOption({ label: "Every 6 hours" });
      await expect(frequency).toHaveValue("6h");
      const fullWidth = await valueWidth();
      await showScreen(page, "Library");
      for (const factor of [2, 3, 4, 5]) {
        await win.evaluate(
          (window, zoom) => window.webContents.setZoomFactor(zoom),
          factor
        );
        await expect
          .poll(() => page.evaluate(() => innerWidth))
          .toBeLessThanOrEqual(Math.ceil(640 / factor));
        await expectContentFits(page);
        const box = (await input.boundingBox())!;
        expect
          .soft((await find.boundingBox())!.y)
          .toBeGreaterThanOrEqual(box.y + box.height);
        await openSettings(page);
        await expect(page.getByRole("radiogroup")).toBeVisible();
        await expectContentFits(page);
        expect.soft(await valueWidth()).toBeGreaterThanOrEqual(fullWidth - 1);
        await showScreen(page, "Library");
      }
    }
  );
});

async function expectTargetSize(control: Locator) {
  const bounds = await control.boundingBox();
  expect(bounds!.width).toBeGreaterThanOrEqual(24);
  expect(bounds!.height).toBeGreaterThanOrEqual(24);
}

async function expectFocusRing(control: Locator) {
  await expect(control).toBeFocused();
  const visible = await control.evaluate((el) => {
    const style = getComputedStyle(el);
    const bounds = el.getBoundingClientRect();
    const ring =
      parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    if (!el.matches(":focus-visible") || ring <= 0) return false;
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflow === "visible") continue;
      const clip = node.getBoundingClientRect();
      if (
        bounds.left - ring < clip.left ||
        bounds.top - ring < clip.top ||
        bounds.right + ring > clip.right ||
        bounds.bottom + ring > clip.bottom
      )
        return false;
    }
    return true;
  });
  expect(visible).toBe(true);
}

async function expectHoverCorners(row: Locator, radius: string) {
  const header = row
    .getByRole("button", { name: /^(Expand|Collapse) / })
    .locator("..");
  await header.hover();
  await expect(header).toHaveCSS("border-bottom-left-radius", radius);
  await expect(header).toHaveCSS("border-bottom-right-radius", radius);
}

test("long managed search results wrap and Clear filters is keyboard accessible at 200% in forced colours", async () => {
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
      const search = page.getByRole("searchbox", {
        name: "Search managed Skills",
      });
      const query = "Xyz".repeat(60);
      await search.fill(query);
      const heading = page.getByRole("heading", {
        name: `No managed Skills match “${query}”`,
      });
      await expect(heading).toBeVisible();
      await expect(search).toBeFocused();
      await expect(search.locator("..")).toHaveCSS("outline-style", "solid");
      await expectTargetSize(search);
      for (const area of [
        page.getByRole("main"),
        heading.locator(".."),
        heading,
      ]) {
        expect(
          await area.evaluate((el) => el.scrollWidth - el.clientWidth)
        ).toBeLessThanOrEqual(1);
      }

      const clear = page.getByRole("button", { name: "Clear filters" });
      for (const control of [
        page.getByRole("button", { name: "Clear search" }),
        page.getByRole("combobox", { name: "Filter by AI tool" }),
        page.getByRole("button", { name: "All 0" }),
        page.getByRole("button", { name: "Updates available 0" }),
        page.getByRole("button", { name: "Needs attention 0" }),
        clear,
      ]) {
        await page.keyboard.press("Tab");
        await expectFocusRing(control);
        await expectTargetSize(control);
      }
      await expectContrast(clear);
      await page.keyboard.press("Enter");
      await expect(search).toBeFocused();
      await expect(search).toBeInViewport({ ratio: 1 });
      await expect(search).toHaveValue("");
      await expect(row).toBeVisible();
    }
  );
});

test("only a collapsed last visible Skill row has rounded bottom corners on hover", async () => {
  await withCaptureSession({ fakeGitHub: true }, async ({ page, github }) => {
    const slides = { "slides/SKILL.md": slidesFiles["SKILL.md"] };
    github!.publish("acme/tools", {
      files: { ...slides, "pdf-tools/SKILL.md": pdfToolsFiles["SKILL.md"] },
    });
    await installSkills(page, "acme/tools", ["pdf-tools", "slides"]);
    const first = libraryRow(page, "pdf-tools");
    const last = libraryRow(page, "slides");

    await expectHoverCorners(first, "0px");
    await expectHoverCorners(last, "9px");
    await last.getByRole("button", { name: "Expand slides" }).click();
    await expectHoverCorners(last, "0px");
    await last.getByRole("button", { name: "Collapse slides" }).click();
    await expectHoverCorners(last, "9px");

    // Inspection temporarily shows just the affected row.
    github!.publish("acme/tools", { files: slides });
    await checkForUpdates(page);
    await page.getByRole("button", { name: "View affected Skills" }).click();
    await expect(last).toBeHidden();
    await first.getByRole("button", { name: "Collapse pdf-tools" }).click();
    await expectHoverCorners(first, "9px");
    await page.getByRole("button", { name: "Show all Skills" }).click();
    await expectHoverCorners(first, "0px");
  });
});

test("Target disclosures keep their focus rings in forced colours at 200% zoom", async () => {
  await withCaptureSession(
    { width: 640, height: 480, zoom: 200, fakeGitHub: true },
    async ({ page }) => {
      await page.emulateMedia({
        forcedColors: "active",
        reducedMotion: "reduce",
      });
      await openTargets(page);
      const others = page.getByRole("button", {
        name: /Other supported AI tools/,
      });
      const full = page.getByRole("button", {
        name: "Full path for Claude Code",
      });
      const short = page.getByRole("button", {
        name: "Short path for Claude Code",
      });
      await expect(full).toBeVisible();
      await expect(others.locator("svg")).toHaveCSS(
        "transition-duration",
        "0s"
      );
      await expectTargetSize(others);
      await expectContrast(others);
      await others.press("Tab");
      await expectFocusRing(full);
      await expectTargetSize(full);
      await expectContrast(full);
      await page.keyboard.press("Space");
      await expectFocusRing(short);
      await expectTargetSize(short);
      await page.keyboard.press("Shift+Tab");
      await expectFocusRing(others);
    }
  );
});

test("icon buttons have 24px targets and keyboard focus fits inside the Skills list", async () => {
  await withCaptureSession({ fakeGitHub: true }, async ({ page, github }) => {
    const { row, update } = await showUpdate(page, github!);
    const dismiss = page
      .getByRole("button", { name: /^Dismiss notification/ })
      .last();
    await expectTargetSize(dismiss);
    await dismiss.click();
    await page.getByRole("searchbox").fill("pdf");
    await expectTargetSize(page.getByRole("button", { name: "Clear search" }));
    const disclosure = row.getByRole("button", { name: /^Expand/ });
    await expectTargetSize(disclosure);
    await expectTargetSize(update);
    await disclosure.press("Tab");
    const source = row.getByRole("link", { name: /pdf-tools/ });
    await expectFocusRing(source);
    await expectTargetSize(source);
    await page.keyboard.press("Tab");
    await expectFocusRing(update);
    await page.keyboard.press("Shift+Tab");
    await expectFocusRing(source);
    await page.keyboard.press("Shift+Tab");
    await expectFocusRing(disclosure);
  });
});

test("Skill update preferences wrap and keep keyboard focus in forced colours at 200% zoom", async () => {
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
      const updates = page.getByRole("region", { name: "Skill updates" });
      const frequency = updates.getByRole("combobox", {
        name: "Update check frequency",
      });
      const toggle = updates.getByRole("switch", {
        name: "Auto-apply updates",
      });
      await page.getByRole("radio", { name: "Light" }).press("Tab");
      const zoom = page.getByRole("group", { name: "Zoom" });
      for (const name of ["Zoom out", "Zoom in", "Reset zoom"]) {
        const button = zoom.getByRole("button", { name });
        await expectTargetSize(button);
        await expectFocusRing(button);
        await page.keyboard.press("Tab");
      }
      await expectTargetSize(frequency);
      await expectFocusRing(frequency);
      await page.keyboard.press("ArrowUp");
      await expect(frequency).toHaveValue("6h");
      await expectFocusRing(frequency);
      await page.keyboard.press("Tab");
      await expectTargetSize(toggle);
      await expectFocusRing(toggle);
      await expectSwitchContrast(toggle);
      await page.keyboard.press("Space");
      await expect(toggle).toBeChecked();
      await expectFocusRing(toggle);
      await expectSwitchContrast(toggle);
      const help = updates.getByText(/skips Modified copies/);
      const summary = updates.getByText(
        "Check every 6 hours and apply eligible updates automatically"
      );
      const label = (await updates
        .getByText("Current behaviour")
        .boundingBox())!;
      const value = (await summary.boundingBox())!;
      expect(value.y).toBeGreaterThanOrEqual(label.y + label.height);
      expect(value.x).toBeCloseTo(label.x, 0);
      for (const text of [help, summary]) {
        await expect(text).toBeVisible();
        await expectContrast(text);
        expect(
          await text.evaluate(
            (el) =>
              el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)
          )
        ).toBeGreaterThan(1.5);
      }
      for (const element of [
        page.getByRole("main"),
        zoom,
        updates,
        frequency.locator(".."),
        toggle.locator(".."),
        help,
        summary,
      ]) {
        expect(
          await element.evaluate((el) => el.scrollWidth - el.clientWidth)
        ).toBeLessThanOrEqual(1);
      }
      await page.keyboard.press("Shift+Tab");
      await expectFocusRing(frequency);
    }
  );
});

test("repository and Skill chevrons use the same transition and respect reduced motion", async () => {
  await withCaptureSession({ fakeGitHub: true }, async ({ page, github }) => {
    github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const row = await installSkill(page, "acme/pdf-tools", "pdf-tools");
    const group = page.getByRole("button", { name: /^acme\/pdf-tools/ });
    const skill = row.getByRole("button", { name: /^Expand/ });
    const chevrons = [group.locator("svg").first(), skill.locator("svg")];
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const icon of chevrons) {
      await expect(icon).toHaveCSS("transition-property", "transform");
      await expect(icon).toHaveCSS("transition-duration", "0.12s");
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const icon of chevrons) {
      await expect(icon).toHaveCSS("transition-duration", "0s");
    }
  });
});

test("reduced motion stops switch and Add Skill disclosure transitions", async () => {
  await withCaptureSession({ fakeGitHub: true }, async ({ page, github }) => {
    await openSettings(page);
    const toggle = page.getByRole("switch", { name: "Auto-apply updates" });
    await expectTargetSize(toggle);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(toggle).toHaveCSS("transition-duration", "0s");
    expect(
      await toggle.evaluate(
        (el) => getComputedStyle(el, "::after").transitionDuration
      )
    ).toBe("0s");
    await showScreen(page, "Library");
    github!.publish("acme/collection", {
      files: {
        "forms/SKILL.md": pdfToolsFiles["SKILL.md"],
        "slides/SKILL.md": slidesFiles["SKILL.md"],
      },
    });
    await page.getByRole("button", { name: "Add to Library" }).click();
    await page
      .getByRole("textbox", { name: "GitHub repository" })
      .fill("acme/collection");
    await page.getByRole("button", { name: "Find Skill" }).click();
    const files = page.locator("summary").first();
    await expect(files.locator("svg")).toHaveCSS("transition-duration", "0s");
    await expectTargetSize(files);
    await page
      .getByRole("checkbox", { name: "Select all Skills" })
      .press("Tab");
    const pdf = page.getByRole("checkbox", { name: "pdf-tools" });
    await expectFocusRing(pdf);
    await page.keyboard.press("Tab");
    await expectFocusRing(files);
    const folder = page.getByText("forms", { exact: true });
    await expect(folder).toBeHidden();
    const before = await files.boundingBox();
    const checkbox = await pdf.boundingBox();
    expect(before!.y).toBeLessThanOrEqual(checkbox!.y);
    expect(before!.y + before!.height).toBeGreaterThanOrEqual(
      checkbox!.y + checkbox!.height
    );
    await files.press("Enter");
    await expect(folder).toBeVisible();
    await expect(files).toBeFocused();
    expect(await files.boundingBox()).toEqual(before);
    await expect(pdf).not.toBeChecked();
    await expect(page.getByRole("list", { name: "Files" })).toHaveText(
      "SKILL.md"
    );
  });
});
