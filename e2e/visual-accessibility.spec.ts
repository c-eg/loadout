import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import type { FakeGitHub } from "../src/core/testing/fake-github";
import {
  pdfToolsFiles,
  revisedPdfToolsFiles,
} from "../src/core/testing/skill-fixtures";
import {
  checkForUpdates,
  chooseFilter,
  installSkill,
  libraryRow,
  openSettings,
  openTool,
  regainFocus,
  setTargetEnabled,
  skillsFolderOf,
} from "./loadout-ui";
import { seedClaudeAndCodex } from "./profiles";
import { expectContrast } from "./contrast";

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

// Changes Claude Code's copy as another program would.
async function modifyPdfTools(page: Page) {
  const folder = (await skillsFolderOf(page, "Claude Code"))!;
  await writeFile(join(folder, "pdf-tools", "local.md"), "mine");
  await regainFocus(page);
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
        await expectContrast(updates.getByText("1", { exact: true }));
        const dot = updates.locator(".nav-attention-dot");
        await expectContrast(dot, "fill");
        await expectContrast(update, "fill");
        await expectContrast(update);
        await update.hover();
        await expectContrast(update);
        await expectContrast(page.getByText(/^Check again at /).last());

        await openTool(page, "Claude Code");
        const side = page
          .getByRole("navigation", { name: "Skills by AI tool" })
          .getByRole("button");

        for (const item of await side.all()) {
          await expectContrast(item);
        }

        await expectContrast(dot, "fill");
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
        const filter = page.getByRole("button", { name: /^Show: / });
        await expectContrast(filter, "border");
        await expectContrast(filter);
        await filter.click();

        for (const name of [/^All /, /^Off /]) {
          const choice = page.getByRole("button", { name });
          await expectContrast(choice.locator("span").first());
          await expectContrast(choice.locator("span").last());
        }

        await page.getByRole("button", { name: /^Off / }).click();
        await expectContrast(filter, "border");
        await expectContrast(filter);
        await toggle.click();
        // None are off now, so the list is back to all of them.
        await expect(filter).toHaveAccessibleName("Show: All 1");
        await modifyPdfTools(page);
        await chooseFilter(page, "Modified 1");
        await expectContrast(filter, "border");
        await expectContrast(filter);
        await filter.click();
        const modified = page.getByRole("button", { name: /^Modified 1$/ });

        for (const part of await modified.locator("span").all()) {
          await expectContrast(part);
        }

        await page.keyboard.press("Escape");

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

        for (const choices of await page.getByRole("radiogroup").all()) {
          await expectContrast(choices, "border");
        }

        const switches = page.getByRole("switch");
        await expect(switches).toHaveCount(
          process.platform === "win32" ? 5 : 2
        );

        for (const control of await switches.all()) {
          await expectSwitchContrast(control);
        }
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
      const dot = page
        .getByRole("navigation", { name: "Skills by AI tool" })
        .locator(".nav-attention-dot");

      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ forcedColors: "active", colorScheme });
        await expectContrast(current, "fill");
        await expectContrast(current);
        await expectContrast(update);
        await expectContrast(update, "border");
        await expectContrast(dot, "fill");
      }

      await openTool(page, "Claude Code");
      await expectContrast(dot, "fill");
      const item = page
        .getByRole("navigation", { name: "Skills by AI tool" })
        .getByRole("button", { name: /^Claude Code/ });
      await expect(item).toHaveAttribute("aria-current", "page");
      await expectContrast(item, "fill");
      await expectContrast(item);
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
      await toggle.click();
      await expect(toggle).toBeChecked();
      await modifyPdfTools(page);
      await chooseFilter(page, "Modified 1");
      await page.getByRole("button", { name: "Show: Modified 1" }).click();
      const modified = page.getByRole("button", { name: /^Modified 1$/ });
      await expect(modified).toHaveAttribute("aria-current", "true");
      await expectContrast(modified, "fill");

      for (const part of await modified.locator("span").all()) {
        await expectContrast(part);
      }

      await page.keyboard.press("Escape");
      await openSettings(page);
      const choice = page
        .getByRole("radiogroup", { name: "Theme" })
        .getByText("Light");
      await expectContrast(choice, "fill");
      await expectContrast(choice);
    }
  );
});
