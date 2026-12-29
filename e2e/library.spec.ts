import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  namedSkillFiles,
  collectionFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import {
  checkForUpdates,
  dismissNotifications,
  findSkills,
  installSkill,
  installSkills,
  libraryRow,
  openLibrary,
  openSettings,
  openSkill,
  openTool,
  openUpdates,
  setTargetEnabled,
  waitForFontsAndFrame,
} from "./loadout-ui";
import {
  useElectronFixture,
  setPageZoom,
  expectFits,
} from "./electron-fixture";

const fixture = useElectronFixture();
const {
  isolatedEnvironment,
  launchLoadout,
  launchNarrowWindowWithSkillSource,
  openWithMixedDrift,
} = fixture;

test("returns to the same place in a long Library from a Skill's page", async () => {
  const names = Array.from({ length: 20 }, (_, i) => `sample-${10 + i}`);
  fixture.github.publish("acme/samples", { files: collectionFiles(names) });
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await installSkills(page, "acme/samples", names);
  await dismissNotifications(page);
  const main = page.getByRole("main");
  const row = libraryRow(page, "sample-24").getByRole("button");
  await row.scrollIntoViewIfNeeded();
  const position = await main.evaluate((el) => el.scrollTop);
  expect(position).toBeGreaterThan(0);
  await row.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: "sample-24" })
  ).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", 0);
  await page
    .getByRole("article")
    .getByRole("button", { name: "All Skills" })
    .press("Enter");
  await expect(row).toBeFocused();
  await expect(main).toHaveJSProperty("scrollTop", position);
});

test("searches the Library and clears an empty result by keyboard", async () => {
  const { window, row } = await openWithMixedDrift();
  fixture.github.publish("acme/slides", { files: slidesFiles });
  const slides = await installSkill(window, "acme/slides", "slides");
  const search = window.getByRole("searchbox", { name: "Search your Skills" });
  await search.fill("FORMS");
  await expect(row).toBeVisible();
  await expect(slides).toBeHidden();
  await search.press("Tab");
  const clear = window.getByRole("button", { name: "Clear search" });
  await expect(clear).toBeFocused();
  await expect(clear).toHaveCSS("outline-style", "solid");
  await window.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(slides).toBeVisible();
  await search.fill("nothing like it");
  await expect(
    window.getByRole("heading", { name: "No Skills match “nothing like it”" })
  ).toBeVisible();
  await window
    .getByRole("button", { name: "Clear search" })
    .last()
    .press("Enter");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(row).toBeVisible();
});

test("fits every page from the smallest window up to 500% zoom", async () => {
  test.slow();
  const { app, window } = await openWithMixedDrift();
  const long = "writing-" + "w".repeat(56);
  const notes = "project-notes-" + "n".repeat(50);
  const folder = join(fixture.homeDir, ".claude", "skills", notes);
  await mkdir(folder);
  await writeFile(join(folder, "SKILL.md"), "Local notes");
  fixture.github.publish("acme/writing", { files: namedSkillFiles(long) });
  await installSkill(window, "acme/writing", long);
  fixture.github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
  await checkForUpdates(window);
  await dismissNotifications(window);
  const repository = "acme/" + "presentation".repeat(7) + "tools";
  fixture.github.publish(repository, {
    files: {
      "slides/SKILL.md": slidesFiles["SKILL.md"],
      "slides/scripts/collect.py": "print()",
      "other/SKILL.md": namedSkillFiles("other-" + "o".repeat(50))["SKILL.md"],
    },
  });
  const native = await app.browserWindow(window);
  await native.evaluate((win) => win.setSize(640, 480));

  for (const zoom of [1, 2, 3, 5]) {
    await setPageZoom(app, window, zoom);
    await expect
      .poll(() => window.evaluate(() => innerWidth))
      .toBeLessThanOrEqual(Math.ceil(640 / zoom));
    const at = `at ${zoom * 100}%`;
    await openLibrary(window);
    await expect(libraryRow(window, long)).toBeVisible();
    await expectFits(window, `Library ${at}`);
    await openTool(window, "Claude Code");
    await expectFits(window, `AI tool ${at}`);
    await window.getByRole("button", { name: /^Show: / }).click();
    await expect(window.getByRole("list", { name: "Show" })).toBeVisible();
    await expectFits(window, `The filter's menu ${at}`);
    await window.getByRole("button", { name: /^On / }).click();
    await expectFits(window, `What is on in an AI tool ${at}`);
    await openSkill(window, "pdf-tools");
    await expectFits(window, `Skill ${at}`);
    await openUpdates(window);
    await expectFits(window, `Updates ${at}`);
    await openSettings(window);
    await expectFits(window, `Settings ${at}`);
    await findSkills(window, repository);
    await window.getByRole("checkbox", { name: "slides" }).check();
    await window.getByRole("checkbox", { name: "Claude Code" }).check();
    await expectFits(window, `Add Skills ${at}`);
  }
});

test("shows several Skills at once, even in the smallest window", async () => {
  const names = ["code-review", "notes", "pdf-tools", "slides", "writing"];
  fixture.github.publish("acme/tools", { files: collectionFiles(names) });
  await fixture.sandbox.installClaudeCode();
  const app = await launchLoadout(isolatedEnvironment(), [
    "--force-device-scale-factor=1",
  ]);
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkills(page, "acme/tools", names);
  await dismissNotifications(page);
  const main = page.getByRole("main");
  const rows = main.locator("[data-skill]");
  const win = await app.browserWindow(page);

  for (const [width, height, zoom, complete] of [
    [960, 700, 1, 5],
    [640, 480, 1.25, 3],
  ] as const) {
    await win.evaluate((window, size) => window.setSize(...size), [
      width,
      height,
    ] as const);
    await setPageZoom(app, page, zoom);
    await expect
      .poll(() => page.evaluate(() => [innerWidth, innerHeight]))
      .toEqual([width / zoom, height / zoom]);
    await waitForFontsAndFrame(page);
    const bounds = (await main.boundingBox())!;
    const visible = await rows.evaluateAll(
      (elements, viewport) =>
        elements.filter((el) => {
          const row = el.getBoundingClientRect();

          return (
            row.top >= viewport.y && row.bottom <= viewport.y + viewport.height
          );
        }).length,
      bounds
    );
    expect(
      visible,
      `${width} × ${height} at ${zoom * 100}%`
    ).toBeGreaterThanOrEqual(complete);
  }
});

test("returns focus to the Skill switch after asking about its edits", async () => {
  const { window } = await openWithMixedDrift();
  const skill = await openSkill(window, "pdf-tools");
  const trigger = skill.getByRole("switch", { name: "Claude Code" });
  await trigger.press("Space");
  const dialog = window.getByRole("alertdialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await window.keyboard.press("Shift+Tab");
  await expect(
    dialog.getByRole("button", { name: "Delete and turn off" })
  ).toBeFocused();
  await window.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await window.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("highlights and opens a repository from anywhere on its row", async () => {
  await fixture.sandbox.installClaudeCode();
  fixture.github.publish("acme/tools", {
    files: collectionFiles(["alpha", "beta"]),
  });
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkills(page, "acme/tools", ["alpha", "beta"]);
  await openTool(page, "Claude Code");
  await page.getByRole("switch", { name: "alpha in Claude Code" }).click();
  const name = page.getByRole("button", { name: "acme/tools", exact: true });
  const band = page.locator(".band", { has: name });

  function background() {
    return band.evaluate((el) => getComputedStyle(el).backgroundColor);
  }

  const tally = band.getByText("1 of 2 on");
  await expect(tally).toBeVisible();
  await page.mouse.move(0, 0);
  const plain = await background();
  await tally.hover({ force: true });
  await expect.poll(background).not.toBe(plain);
  await expect(name).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(name).toHaveAttribute("aria-expanded", "true");
  await tally.click({ force: true });
  await expect(name).toHaveAttribute("aria-expanded", "false");

  // Its other button is on its own.
  const rest = band.getByRole("button", { name: /^Turn on all/ });
  await rest.hover();
  await expect.poll(background).toBe(plain);
  await rest.click();
  await expect(band.getByText("All 2 on")).toBeVisible();
  await expect(name).toHaveAttribute("aria-expanded", "false");
});

test("marks an edited copy in both themes", async () => {
  const { window } = await openWithMixedDrift();
  const skill = await openSkill(window, "pdf-tools");
  const modified = skill.getByText("Modified outside Loadout");
  await window.emulateMedia({ colorScheme: "light" });
  await expect(modified).toHaveCSS("color", "rgb(134, 73, 0)");
  await window.emulateMedia({ colorScheme: "dark" });
  await expect(modified).toHaveCSS("color", "rgb(255, 207, 123)");
});
