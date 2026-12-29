import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { renameWithTransientLockRetry } from "../src/core/storage/atomic-rename";
import {
  filesIn,
  linkFolder,
  removePath,
} from "../src/core/testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { loadoutBridgeChannels } from "../src/shared/loadout-bridge";
import {
  chooseFilter,
  checkForUpdates,
  disableTarget,
  dismissNotifications,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  openSkill,
  regainFocus,
  setTargetEnabled,
  turnOffEverySkill,
} from "./loadout-ui";
import { seedUnmanagedNotes } from "./profiles";
import {
  useElectronFixture,
  setPageZoom,
  expectFits,
  holdWriteFailure,
  finishCooldown,
} from "./electron-fixture";

const fixture = useElectronFixture();
const { launchLoadout, launchNarrowWindowWithSkillSource } = fixture;

function claudeFolder() {
  return join(fixture.homeDir, ".claude");
}

function movedClaudeFolder() {
  return join(fixture.homeDir, ".claude-moved");
}

function opencodeSkillsFolder() {
  return join(fixture.homeDir, ".config", "opencode", "skills");
}

// Each way Claude Code becomes unavailable while its saved enabled choice stays
// on, and where its copy of pdf-tools sits in the meantime.
const claudeCodeLifecycles = {
  "its config folder comes back": {
    interrupt: () =>
      renameWithTransientLockRetry(claudeFolder(), movedClaudeFolder(), {
        overwrite: "forbid",
      }),
    recover: () =>
      renameWithTransientLockRetry(movedClaudeFolder(), claudeFolder(), {
        overwrite: "forbid",
      }),
    copyWhileUnavailable: () =>
      join(movedClaudeFolder(), "skills", "pdf-tools"),
  },
  "its Skills Folder clash is resolved": {
    async interrupt() {
      await mkdir(join(fixture.homeDir, ".config", "opencode"), {
        recursive: true,
      });
      await linkFolder(join(claudeFolder(), "skills"), opencodeSkillsFolder());
    },
    recover: () => removePath(opencodeSkillsFolder()),
    copyWhileUnavailable: () => join(claudeFolder(), "skills", "pdf-tools"),
  },
};

for (const [recovery, lifecycle] of Object.entries(claudeCodeLifecycles)) {
  test(`@smoke brings Claude Code's unmodified copy up to date from the Library once ${recovery}`, async () => {
    await mkdir(claudeFolder());
    const original = skillMarkdown(
      "name: pdf-tools\ndescription: Fill in and merge PDF forms."
    );
    fixture.github.publish("acme/pdf-tools", {
      files: { "SKILL.md": original },
    });
    const app = await launchLoadout();
    const window = await app.firstWindow();
    await setTargetEnabled(window, "Claude Code", true);
    await installSkill(window, "acme/pdf-tools", "pdf-tools");

    await lifecycle.interrupt();
    const updated = skillMarkdown(
      "name: pdf-tools\ndescription: Updated PDF instructions."
    );
    fixture.github.publish("acme/pdf-tools", {
      files: { "SKILL.md": updated },
    });
    await checkForUpdates(window);
    await window.getByRole("button", { name: "Update pdf-tools" }).click();
    await openLibrary(window);
    await expect(libraryRow(window, "pdf-tools")).toContainText(
      "Updated PDF instructions."
    );
    const unavailableCopy = join(lifecycle.copyWhileUnavailable(), "SKILL.md");
    expect(await readFile(unavailableCopy, "utf8")).toBe(original);

    await lifecycle.recover();
    await regainFocus(window);
    await openSettings(window);
    await expect(
      window.getByRole("switch", { name: "Manage Skills for Claude Code" })
    ).toBeChecked();
    const copy = join(claudeFolder(), "skills", "pdf-tools", "SKILL.md");
    expect(await readFile(copy, "utf8")).toBe(updated);
    await finishCooldown(app);
    await checkForUpdates(window);
    await expect(window.getByText("All Skills are up to date.")).toBeVisible();
    const skill = await openSkill(window, "pdf-tools");
    await expect(
      skill.getByRole("switch", { name: "Claude Code" })
    ).toBeChecked();
  });
}

async function openNarrowSettingsWithSkill() {
  const app = await launchNarrowWindowWithSkillSource();
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  await installSkill(page, "acme/pdf-tools", "pdf-tools");
  await dismissNotifications(page);
  await openSettings(page);
  const trigger = page.getByRole("switch", {
    name: "Manage Skills for Claude Code",
  });
  const dialog = page.getByRole("alertdialog", {
    name: "Stop managing Claude Code?",
  });

  return {
    app,
    page,
    trigger,
    dialog,
    cancel: dialog.getByRole("button", { name: "Cancel" }),
    leave: dialog.getByRole("button", { name: /^Leave it/ }),
    remove: dialog.getByRole("button", { name: /^Delete it/ }),
  };
}

test("keeps the AI tool's switch in view through a failed clean-up and lets the keyboard retry safely", async () => {
  const { app, page, trigger, cancel, leave, remove } =
    await openNarrowSettingsWithSkill();
  const failCleanup = await holdWriteFailure(
    app,
    loadoutBridgeChannels.removeManagedSkillsFromTarget
  );
  await setPageZoom(app, page, 2);
  await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(2);
  await trigger.press("Space");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAttribute("aria-disabled", "true");
  await expect(trigger).toBeFocused();
  await failCleanup.evaluate((fail) => fail());
  await expect(
    page.getByRole("alert").filter({ hasText: "Test write failure" })
  ).toBeVisible();
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await expect(trigger).toBeChecked();

  await page.keyboard.press("Space");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(leave).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).not.toBeChecked();
  await expect(trigger).toBeFocused();
  await expect(page.locator('[aria-live="polite"]')).toContainText(
    "Loadout stopped managing Skills for Claude Code."
  );
  expect(
    await filesIn(join(fixture.homeDir, ".claude", "skills", "pdf-tools"))
  ).toEqual(pdfToolsFiles);
});

test("keeps the choices about an AI tool's Skills reachable by keyboard at high zoom in forced colours", async () => {
  const { app, page, trigger, dialog, cancel, leave, remove } =
    await openNarrowSettingsWithSkill();
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });

  for (const zoom of [2, 5]) {
    await setPageZoom(app, page, zoom);
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(zoom);
    await trigger.press("Space");
    await expect(cancel).toBeFocused();

    for (const choice of [leave, remove, cancel]) {
      await page.keyboard.press("Tab");
      await expect(choice).toBeFocused();
      await expect(choice).toHaveCSS("outline-style", "solid");
      const box = (await choice.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
      await choice.click({ trial: true });
    }

    await expectFits(page, `Stop managing at ${zoom * 100}%`);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeChecked();
  }
});

test("@smoke deletes unchanged copies when it stops managing an AI tool, then leaves its folder alone", async () => {
  const skillsFolder = join(fixture.homeDir, ".claude", "skills");
  await seedUnmanagedNotes(skillsFolder);
  await fixture.sandbox.installCursor();

  for (const name of ["pdf-tools", "slides"]) {
    fixture.github.publish(`acme/${name}`, { files: namedSkillFiles(name) });
  }

  const window = await (await launchLoadout()).firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await setTargetEnabled(window, "Cursor", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await installSkill(window, "acme/slides", "slides");
  await writeFile(join(skillsFolder, "slides", "notes.md"), "mine");

  await disableTarget(window, "Claude Code", "clean up");
  await expect(
    window.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeFocused();
  await expect(
    window
      .getByRole("region", { name: "Notifications" })
      .getByRole("status")
      .filter({ hasText: /^Loadout stopped managing Skills/ })
  ).toHaveText(
    "Loadout stopped managing Skills for Claude Code and deleted 1 Skill there. slides was modified there, so Loadout left it in place."
  );
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes", "slides"]);

  const slides = join(skillsFolder, "slides", "SKILL.md");
  const before = await readFile(slides, "utf8");
  fixture.github.publish("acme/slides", {
    files: {
      "SKILL.md": skillMarkdown("name: slides\ndescription: New slides."),
    },
  });
  await checkForUpdates(window);
  await window.getByRole("button", { name: "Update slides" }).click();
  await openLibrary(window);
  await expect(libraryRow(window, "slides")).toContainText("New slides.");
  await expect(
    window.getByRole("region", { name: "Added outside Loadout" })
  ).toHaveCount(0);
  const skill = await openSkill(window, "slides");
  await expect(skill.getByRole("switch", { name: "Claude Code" })).toHaveCount(
    0
  );
  expect(await readFile(slides, "utf8")).toBe(before);
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes", "slides"]);
});

test("turns off every Skill in an AI tool on request, still managing it", async () => {
  const skillsFolder = join(fixture.homeDir, ".claude", "skills");
  await seedUnmanagedNotes(skillsFolder);
  fixture.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  fixture.github.publish("acme/slides", { files: slidesFiles });
  const window = await (await launchLoadout()).firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  await installSkill(window, "acme/slides", "slides");
  expect(await turnOffEverySkill(window, "Claude Code")).toBe(
    "Turned off 2 Skills in Claude Code."
  );
  await chooseFilter(window, "Off 2");
  await expect(
    window.getByRole("switch", { name: "pdf-tools in Claude Code" })
  ).not.toBeChecked();
  expect(await readdir(skillsFolder)).toEqual(["notes"]);
});
