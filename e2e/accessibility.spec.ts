import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import { gate } from "../src/core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  revisedPdfToolsFiles,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  chooseFilter,
  checkForUpdates,
  dismissNotifications,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  openSkill,
  openTool,
  openUpdates,
  regainFocus,
  setTargetEnabled,
  setupHeading,
} from "./loadout-ui";
import {
  environmentWithFakeGitHub,
  seedClaudeAndCodex,
  seedClaudeSkill,
  seedMixedDrift,
  seedUnmanagedNotes,
} from "./profiles";
import { expectTheme, scan } from "./axe";

async function seedLibrary(
  sandbox: Awaited<ReturnType<typeof createElectronSandbox>>,
  github: FakeGitHub
) {
  const { homeDir } = sandbox;
  const claude = await sandbox.installClaudeCode();
  await sandbox.installCursor();
  const { engine } = await seedClaudeSkill({
    dataDir: join(sandbox.root, "Loadout Development"),
    homeDir,
    env: sandbox.env,
    github,
    repository: "acme/pdf-tools",
    files: pdfToolsFiles,
  });
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: false,
  });
  await engine.setTargetEnabled("cursor", true);
  await engine.setSkillActiveInTarget({
    skillName: "pdf-tools",
    targetId: "cursor",
    active: true,
  });
  github.publish("acme/slides", { files: slidesFiles });
  const { skills } = await engine.previewSource("acme/slides");
  await engine.installSkills([
    { source: skills[0]!.source, targetIds: ["claude-code"] },
  ]);

  await seedMixedDrift(homeDir);
  await seedUnmanagedNotes(claude);

  return engine;
}

async function scanConfirmation(
  trigger: Locator,
  name: string,
  { key = "Enter", initialFocus = "Cancel", returnFocus = trigger } = {}
) {
  const page = trigger.page();
  await trigger.press(key);
  const dialog = page.getByRole("alertdialog", { name, exact: true });
  await expect(dialog.and(page.locator("dialog:modal"))).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(/.+/);
  await expect(
    dialog.getByRole("button", { name: initialFocus, exact: true })
  ).toBeFocused();
  await scan(page, name);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(returnFocus).toBeFocused();
}

// Seeds a real profile, then opens it in the chosen theme.
async function withSeededLibrary(
  theme: "light" | "dark",
  run: (session: {
    page: Page;
    github: FakeGitHub;
    homeDir: string;
  }) => Promise<void>,
  extraEnv: (homeDir: string) => Record<string, string> = () => ({})
) {
  const sandbox = await createElectronSandbox();
  const github = await startFakeGitHub();

  try {
    const engine = await seedLibrary(sandbox, github);
    await engine.setAppearance(theme);
    const app = await sandbox.launch({
      env: {
        ...environmentWithFakeGitHub(sandbox, github),
        ...extraEnv(sandbox.homeDir),
      },
    });
    const page = await app.firstWindow();
    await expect(libraryRow(page, "pdf-tools")).toBeVisible();
    await expectTheme(page, theme);
    await run({ page, github, homeDir: sandbox.homeDir });
  } finally {
    await Promise.all([sandbox.close(), github.close()]);
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`axe (${theme}): Library, Skills, confirmations and notifications`, async () => {
    await withSeededLibrary(theme, async ({ page, github }) => {
      await expect(libraryRow(page, "pdf-tools")).toContainText(
        "Modified in Claude Code"
      );
      await scan(page, "Every Skill, with edits and Skills added elsewhere");
      const group = page.getByRole("button", { name: "acme/pdf-tools" });
      await group.press("Enter");
      await expect(group).toHaveAttribute("aria-expanded", "false");
      await scan(page, "A closed repository");
      await group.press("Enter");
      const search = page.getByRole("searchbox");
      await search.fill("nothing like it");
      await expect(
        page.getByRole("heading", { name: /^No Skills match/ })
      ).toBeVisible();
      await scan(page, "A search with no matches");
      await search.fill("");
      await page.getByRole("button", { name: /^Show: / }).click();
      await expect(page.getByRole("list", { name: "Show" })).toBeVisible();
      await scan(page, "What a list of Skills can show");
      await page.keyboard.press("Escape");

      const skill = await openSkill(page, "pdf-tools");
      const claude = skill.getByRole("switch", { name: "Claude Code" });
      await expect(claude).toHaveAccessibleDescription(
        "Modified outside Loadout"
      );
      await scan(page, "A Skill with an edited and a deleted copy");
      await scanConfirmation(claude, "Turn off pdf-tools in Claude Code?", {
        key: "Space",
      });
      await scanConfirmation(
        skill.getByRole("button", { name: /^Resolve… pdf-tools/ }),
        "pdf-tools was modified in Claude Code"
      );
      await scanConfirmation(
        skill.getByRole("button", { name: /^Remove from Library/ }),
        "Remove pdf-tools from your Library?"
      );

      await openLibrary(page);
      await page
        .getByRole("listitem", { name: /^notes/ })
        .getByRole("button")
        .click();
      const unmanaged = page.getByRole("article", { name: "notes" });
      await expect(unmanaged).toBeVisible();
      await scan(page, "A Skill added outside Loadout");
      await scanConfirmation(
        unmanaged.getByRole("button", { name: /^Delete… notes/ }),
        "Delete notes from Claude Code?"
      );

      await openUpdates(page);
      await scan(page, "Updates with nothing to decide");
      github.simulateRateLimit(3600);
      await checkForUpdates(page);
      await expect(
        page.getByRole("button", { name: "Set up in Settings" })
      ).toBeVisible();
      await scan(page, "A check GitHub limited");
    });
  });

  test(`axe (${theme}): a Skill modified in several AI tools`, async () => {
    await withSeededLibrary(theme, async ({ page, homeDir }) => {
      const cursor = join(homeDir, ".cursor", "skills", "pdf-tools");
      await mkdir(cursor, { recursive: true });
      await writeFile(join(cursor, "SKILL.md"), "modified here too");
      await regainFocus(page);
      await expect(libraryRow(page, "pdf-tools")).toContainText(
        "Modified in Claude Code and Cursor"
      );
      await chooseFilter(page, "Modified 1");
      await scan(page, "Every modified Skill");
      const resolve = page.getByRole("button", { name: "Resolve… pdf-tools" });
      await resolve.press("Enter");
      const dialog = page.getByRole("alertdialog", {
        name: "pdf-tools was modified in 2 AI tools",
      });
      await expect(dialog.and(page.locator("dialog:modal"))).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Cancel" })
      ).toBeFocused();
      await scan(page, "Modified in several AI tools, before an answer");
      await dialog.getByRole("radio", { name: "Keep it" }).first().check();
      await dialog.getByRole("radio", { name: "Replace it" }).last().check();
      await expect(
        dialog.getByRole("button", { name: "Resolve both" })
      ).toBeEnabled();
      await scan(page, "Modified in several AI tools, with an answer each");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(resolve).toBeFocused();
    });
  });

  test(`axe (${theme}): new versions, decisions and Skills it couldn't check`, async () => {
    await withSeededLibrary(theme, async ({ page, github }) => {
      github.publish("acme/writing", { files: namedSkillFiles("writing") });
      await installSkill(page, "acme/writing", "writing");
      github.publish("acme/writing", {
        files: { ...namedSkillFiles("writing"), "new.md": "New" },
      });
      github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
      github.publish("acme/slides", { files: slidesFiles, private: true });
      await checkForUpdates(page);
      await expect(
        page.getByText("Modified in Claude Code", { exact: true }).last()
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Couldn’t check" })
      ).toBeVisible();
      await scan(page, "A new version of a Skill with edits");
      await dismissNotifications(page);
      await scanConfirmation(
        page.getByRole("button", { name: "Update all…" }),
        "1 Skill was modified outside Loadout"
      );
      const update = page.getByRole("button", { name: "Update… pdf-tools" });
      await scanConfirmation(update, "pdf-tools was modified in Claude Code");
      await update.click();
      const pending = gate();
      github.pauseResponsesUntil(pending.waiting);

      try {
        await page.getByRole("button", { name: "Replace it" }).click();
        await expect(
          page.getByRole("progressbar", { name: "Updating pdf-tools" })
        ).toBeVisible();
        await scan(page, "A new version on its way");
      } finally {
        pending.release();
      }

      await expect(
        page.getByRole("status").filter({ hasText: "Updated pdf-tools." })
      ).toBeVisible();
      await scan(page, "A new version just installed");
    });
  });

  test(`axe (${theme}): AI tools, turning off many Skills and stopping`, async () => {
    await withSeededLibrary(
      theme,
      async ({ page, github, homeDir }) => {
        // A modified copy stays on, so it takes two more to turn off together.
        github.publish("acme/writing", { files: namedSkillFiles("writing") });
        await installSkill(page, "acme/writing", "writing");
        await dismissNotifications(page);
        await openTool(page, "Claude Code");
        await page.getByRole("button", { name: "acme/pdf-tools" }).click();
        await expect(
          page.getByRole("switch", { name: "pdf-tools in Claude Code" })
        ).toHaveAccessibleDescription("Modified outside Loadout");
        await scan(page, "An AI tool's Skills");
        await chooseFilter(page, /^On /);
        const off = page.getByRole("button", { name: "Turn off all Skills…" });
        await expect(off).toBeVisible();
        await scan(page, "What is on in an AI tool");
        await scanConfirmation(off, "Turn off 2 Skills in Claude Code?");

        const drafts = join(homeDir, ".cursor", "skills", "slides");
        await mkdir(drafts, { recursive: true });
        await writeFile(join(drafts, "SKILL.md"), "my own Skill");
        await regainFocus(page);
        await openTool(page, "Cursor");
        await page.getByRole("button", { name: "acme/slides" }).click();
        await scanConfirmation(
          page.getByRole("switch", { name: "slides in Cursor" }),
          "Cursor already has its own slides",
          { key: "Space", initialFocus: "Keep it" }
        );

        await openSettings(page);
        await expect(page.getByText("Paused", { exact: true })).toHaveCount(2);
        await scan(page, "Settings with paused AI tools");
        await scanConfirmation(
          page.getByRole("switch", { name: "Manage Skills for Claude Code" }),
          "Stop managing Claude Code?",
          { key: "Space" }
        );
      },
      // OpenCode and GitHub Copilot share a Skills Folder, pausing both.
      (homeDir) => ({ OPENCODE_CONFIG_DIR: join(homeDir, ".copilot") })
    );
  });

  test(`axe (${theme}): choosing which Skills an AI tool gets`, async () => {
    const sandbox = await createElectronSandbox();
    const github = await startFakeGitHub();

    try {
      await sandbox.installClaudeCode();
      await sandbox.installCursor();
      const { engine } = await seedClaudeSkill({
        dataDir: join(sandbox.root, "Loadout Development"),
        homeDir: sandbox.homeDir,
        env: sandbox.env,
        github,
        repository: "acme/pdf-tools",
        files: pdfToolsFiles,
      });

      for (const name of ["notes", "charts"]) {
        github.publish(`acme/${name}`, { files: namedSkillFiles(name) });
        const { skills } = await engine.previewSource(`acme/${name}`);
        await engine.installSkills([
          { source: skills[0]!.source, targetIds: ["claude-code"] },
        ]);
      }

      await engine.setTargetEnabled("cursor", true);
      const cursor = join(sandbox.homeDir, ".cursor", "skills");

      for (const name of ["notes", "charts"]) {
        await mkdir(join(cursor, name), { recursive: true });
        await writeFile(join(cursor, name, "SKILL.md"), "my own Skill");
      }

      await engine.setAppearance(theme);
      const app = await sandbox.launch({
        env: environmentWithFakeGitHub(sandbox, github),
      });
      const page = await app.firstWindow();
      await expectTheme(page, theme);
      await openTool(page, "Cursor");
      await expect(
        page.getByRole("heading", { name: "Which Skills should Cursor get?" })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Continue" })
      ).toBeDisabled();
      await scan(page, "Which Skills, before an answer");
      await page
        .getByRole("radio", { name: /^Everything from some repositories/ })
        .check();
      await page.getByRole("checkbox", { name: /^acme\/pdf-tools/ }).check();
      await scan(page, "Which Skills, with a repository chosen");
      await page.getByRole("radio", { name: /^Every Skill/ }).check();
      // The other two need an answer each.
      await page.getByRole("button", { name: "Continue" }).click();

      const own = page.getByRole("region", {
        name: /its own version of 2 Skills/,
      });
      await expect(own).toBeVisible();
      await expect(page.getByRole("button", { name: /^Undo/ })).toBeVisible();
      await scan(page, "An AI tool's own versions, with Undo");
      await own.getByRole("radio", { name: "Replace it" }).first().check();
      await own.getByRole("radio", { name: "Keep it" }).last().check();
      await expect(
        own.getByRole("button", { name: "Replace 1 folder" })
      ).toBeVisible();
      await scan(page, "An own version to replace");
      await own.getByRole("radio", { name: "Keep it" }).first().check();
      await own.getByRole("button", { name: "Done" }).click();
      await dismissNotifications(page);
      await chooseFilter(page, "Off 2");
      await scan(page, "What is off in an AI tool");
    } finally {
      await Promise.all([sandbox.close(), github.close()]);
    }
  });

  test(`axe (${theme}): damaged files`, async () => {
    await withCaptureSession({ theme }, async ({ app, page, userDataDir }) => {
      await expectTheme(page, theme);
      const opened = await app.evaluateHandle(({ shell }) => {
        const folders: string[] = [];
        shell.openPath = async (path) => {
          folders.push(path);

          return "";
        };

        return folders;
      });
      const library = join(userDataDir, "library.json");
      await writeFile(library, "{");
      await page.reload();
      await expect(page.getByRole("alert")).toContainText(
        "library.json is damaged"
      );
      await scan(page, "A damaged Library");
      await page.getByRole("button", { name: "Open folder" }).click();
      await expect.poll(() => opened.jsonValue()).toEqual([userDataDir]);

      await writeFile(library, JSON.stringify({ skills: {} }));
      await writeFile(join(userDataDir, "targets.json"), "{");
      await regainFocus(page);
      await expect(
        page.getByText("Your saved AI tool choices are damaged")
      ).toBeVisible();
      await scan(page, "Damaged AI tool choices");
    });
  });

  test(`axe (${theme}): narrow pages at 200% zoom`, async () => {
    await withCaptureSession(
      {
        theme,
        width: 640,
        height: 480,
        zoom: 200,
        fakeGitHub: true,
        setupSandbox: seedClaudeAndCodex,
      },
      async ({ page, github }) => {
        await expect(setupHeading(page)).toBeVisible();
        await expectTheme(page, theme);
        await scan(page, "First launch at 200%");
        github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
        await setTargetEnabled(page, "Claude Code", true);
        await installSkill(page, "acme/pdf-tools", "pdf-tools");
        await setTargetEnabled(page, "OpenAI Codex", true);
        await openLibrary(page);
        await scan(page, "Library at 200%");
        await openTool(page, "Claude Code");
        await scan(page, "AI tool at 200%");
        await openTool(page, "OpenAI Codex");
        await scan(page, "Which Skills at 200%");
        await page.getByRole("button", { name: "Menu" }).click();
        await scan(page, "Screens menu at 200%");
        await page.keyboard.press("Escape");
        github!.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
        await checkForUpdates(page);
        await expect(
          page.getByRole("button", { name: "Update pdf-tools" })
        ).toBeEnabled();
        await scan(page, "Updates at 200%");
        await openSkill(page, "pdf-tools");
        await scan(page, "Skill at 200%");
      }
    );
  });
}
