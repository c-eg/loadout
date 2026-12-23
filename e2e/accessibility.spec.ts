import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import { removePath } from "../src/core/testing/folder-files";
import { gate } from "../src/core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsFiles,
  pdfToolsSkill,
  revisedPdfToolsFiles,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { loadoutBridgeChannels } from "../src/shared/loadout-bridge";
import { createElectronSandbox } from "./electron";
import {
  checkForUpdates,
  dismissNotifications,
  findSkills,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  openSkill,
  openTool,
  openUpdates,
  regainFocus,
  setTargetEnabled,
  showScreen,
  waitForFontsAndFrame,
} from "./loadout-ui";
import {
  environmentWithFakeGitHub,
  seedClaudeAndCodex,
  seedClaudeSkill,
  seedMixedDrift,
  seedUnmanagedNotes,
} from "./profiles";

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

async function expectTheme(page: Page, theme: "light" | "dark") {
  await expect
    .poll(() =>
      page.evaluate(
        (choice) => matchMedia(`(prefers-color-scheme: ${choice})`).matches,
        theme
      )
    )
    .toBe(true);
}

async function scan(page: Page, state: string) {
  await test.step(state, async () => {
    await waitForFontsAndFrame(page);
    const { violations } = await new AxeBuilder({ page })
      // Electron has a single renderer. Finish in it without opening a blank window.
      .setLegacyMode()
      .withTags([
        "wcag2a",
        "wcag2aa",
        "wcag21a",
        "wcag21aa",
        "wcag22aa",
        "best-practice", // Includes heading order and landmarks.
      ])
      .analyze();
    const failures = violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map(({ target, failureSummary }) => ({
        target,
        failureSummary,
      })),
    }));
    expect.soft(failures, state).toEqual([]);
  });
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
        "Edited in Claude Code"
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

      const skill = await openSkill(page, "pdf-tools");
      const claude = skill.getByRole("switch", { name: "Claude Code" });
      await expect(claude).toHaveAccessibleDescription("Edited");
      await expect(
        skill.getByRole("switch", { name: "Cursor" })
      ).toHaveAccessibleDescription("Deleted");
      await scan(page, "A Skill with an edited and a deleted copy");
      await scanConfirmation(claude, "pdf-tools was edited in Claude Code", {
        key: "Space",
      });
      await scanConfirmation(
        skill.getByRole("button", { name: "Replace it" }),
        "Replace pdf-tools in Claude Code?"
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
      const outside = page.getByRole("article", { name: "notes" });
      await expect(outside).toBeVisible();
      await scan(page, "A Skill added outside Loadout");
      await scanConfirmation(
        outside.getByRole("button", { name: /^Delete… notes/ }),
        "Delete notes from Claude Code?"
      );

      await openUpdates(page);
      await expect(
        page.getByRole("heading", { name: "Changed outside Loadout" })
      ).toBeVisible();
      await scan(page, "Updates with copies changed outside Loadout");
      github.simulateRateLimit(3600);
      await checkForUpdates(page);
      await expect(
        page.getByRole("button", { name: "Sign in with GitHub" })
      ).toBeVisible();
      await scan(page, "A check GitHub limited");
    });
  });

  test(`axe (${theme}): new versions, decisions and Skills it couldn't check`, async () => {
    await withSeededLibrary(theme, async ({ page, github }) => {
      github.publish("acme/pdf-tools", { files: revisedPdfToolsFiles });
      github.publish("acme/slides", { files: slidesFiles, private: true });
      await checkForUpdates(page);
      const row = page.getByRole("listitem", {
        name: "pdf-tools",
        exact: true,
      });
      await expect(
        row.getByRole("button", { name: "Update pdf-tools" })
      ).toBeDisabled();
      await expect(
        page.getByRole("heading", { name: "Couldn’t check" })
      ).toBeVisible();
      await scan(page, "A new version waiting for a decision");
      await dismissNotifications(page);
      await row.getByRole("radio", { name: "Replace" }).check();
      await scan(page, "A new version that replaces edits");
      await row.getByRole("radio", { name: "Keep edits" }).check();
      await page.getByRole("button", { name: "Update", exact: true }).click();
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
        // An edited copy stays on, so it takes two more to turn off together.
        github.publish("acme/writing", { files: namedSkillFiles("writing") });
        await installSkill(page, "acme/writing", "writing");
        await dismissNotifications(page);
        await openTool(page, "Claude Code");
        await page.getByRole("button", { name: "acme/pdf-tools" }).click();
        await expect(
          page.getByRole("switch", { name: "pdf-tools in Claude Code" })
        ).toHaveAccessibleDescription("Edited outside Loadout");
        await scan(page, "An AI tool's Skills");
        await page.getByRole("radio", { name: /^On / }).check();
        const off = page.getByRole("button", { name: "Turn off 2 Skills…" });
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
        await page
          .getByRole("combobox", { name: "New Skills in Claude Code" })
          .selectOption("repositories");
        await expect(
          page.getByText("Tick at least one repository.")
        ).toBeVisible();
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
      await page.getByRole("button", { name: "Turn on 3 Skills" }).click();

      const own = page.getByRole("region", {
        name: /its own version of 2 Skills/,
      });
      await expect(own).toBeVisible();
      await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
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
      await page.getByRole("radio", { name: "Off 2" }).check();
      await scan(page, "What is off in an AI tool");

      github.publish("acme/slides", { files: slidesFiles });
      await findSkills(page, "acme/slides");
      await expect(
        page.getByRole("checkbox", { name: "Cursor" })
      ).toHaveAccessibleDescription("Ticked because it gets every new Skill.");
      await scan(page, "Add Skills following a saved answer");
    } finally {
      await Promise.all([sandbox.close(), github.close()]);
    }
  });

  test(`axe (${theme}): first launch and Add Skills`, async () => {
    await withCaptureSession(
      { theme, fakeGitHub: true, setupSandbox: seedClaudeAndCodex },
      async ({ app, page, github, homeDir }) => {
        github!.publish("acme/collection", {
          files: {
            "stable/pdf-tools/SKILL.md": pdfToolsSkill,
            "beta/pdf-tools/SKILL.md": pdfToolsSkill,
            "design/slides/SKILL.md": slidesFiles["SKILL.md"],
            "design/slides/scripts/collect.py": "# example",
            "design/slides/scripts/format.sh": "# example",
            "notes/SKILL.md": namedSkillFiles("notes")["SKILL.md"],
            "notes/scripts/collect.py": "# example",
            "notes/scripts/format.sh": "# example",
            "broken/SKILL.md": skillMarkdown("name: broken"),
          },
        });
        await expect(
          page.getByRole("checkbox", { name: "Claude Code" })
        ).toBeVisible();
        await expectTheme(page, theme);
        await scan(page, "First launch");
        for (const folder of [
          [".cursor"],
          [".copilot"],
          [".gemini", "config"],
          [".config", "opencode"],
        ])
          await mkdir(join(homeDir, ...folder), { recursive: true });
        await regainFocus(page);
        await expect(
          page.getByRole("checkbox", { name: "All 6 tools" })
        ).toBeVisible();
        await scan(page, "First launch with many AI tools");
        await openLibrary(page);
        await expect(
          page.getByRole("heading", { name: "Your Library is empty" })
        ).toBeVisible();
        await scan(page, "Empty Library");
        await openUpdates(page);
        await scan(page, "Nothing to check yet");

        await findSkills(page, "acme/missing");
        await expect(page.getByRole("alert")).toContainText("acme/missing");
        await scan(page, "A repository Loadout can't see");
        const input = page.getByRole("textbox", { name: "GitHub repository" });
        github!.publish("acme/rejected", {
          files: { "notes/SKILL.md": skillMarkdown("name: notes") },
        });
        github!.publish("acme/collection-old", { files: slidesFiles });
        await input.fill("acme/rejected");
        await input.press("Enter");
        await expect(
          page
            .getByRole("alert")
            .or(page.getByRole("heading", { name: "No Skills found" }))
        ).toBeVisible();
        await scan(page, "A repository with nothing usable");

        await input.fill("acme/collection");
        await input.press("Enter");
        const all = page.getByRole("checkbox", {
          name: "Select all new Skills",
        });
        await expect(all).toBeVisible();
        await expect(
          page.getByText(/isn’t managing any AI tools/)
        ).toBeVisible();
        await scan(page, "New Skills without an AI tool");
        await all.press("Space");
        const folders = page.getByRole("radiogroup", {
          name: "Folder for pdf-tools",
        });
        await expect(folders.getByRole("radio", { checked: true })).toHaveCount(
          0
        );
        await page.getByRole("button", { name: "3 files in slides" }).click();
        await page.getByText("1 folder Loadout can’t use").click();
        await scan(
          page,
          "Competing folders, open files and an unusable folder"
        );
        await folders.getByRole("radio", { name: "stable/pdf-tools" }).check();

        const own = [
          join(homeDir, ".claude", "skills"),
          join(homeDir, ".agents", "skills"),
        ];
        for (const folder of own) await seedUnmanagedNotes(folder);
        const slides = join(own[0]!, "slides");
        await mkdir(slides);
        await writeFile(join(slides, "SKILL.md"), "local slides");
        await setTargetEnabled(page, "Claude Code", true);
        await setTargetEnabled(page, "OpenAI Codex", true);
        await showScreen(page, "Library");
        await page.getByRole("checkbox", { name: "Claude Code" }).check();
        await page.getByRole("checkbox", { name: "OpenAI Codex" }).check();
        await expect(
          page.getByText("3 of these folders already exist.")
        ).toBeVisible();
        await scan(page, "Existing folders waiting for a decision");
        await page.getByRole("button", { name: "Replace all" }).click();
        const replace = page.getByRole("button", {
          name: "Add 3 Skills and replace 3 folders",
        });
        await expect(replace).toBeEnabled();
        await scan(page, "Existing folders to replace");

        // Fail just the window's folder check on its next background refresh.
        await app.evaluate(({ BrowserWindow }, channel) => {
          const ipc = BrowserWindow.getAllWindows()[0]!.webContents.ipc;
          ipc.removeHandler(channel);
          ipc.handle(channel, () => ({
            ok: false,
            message: "Folder unavailable",
          }));
        }, loadoutBridgeChannels.findPlacementConflicts);
        await regainFocus(page);
        await expect(page.getByRole("alert")).toContainText(
          "Folder unavailable"
        );
        await expect(
          page.getByRole("button", { name: "Try again" })
        ).toBeVisible();
        await expect(replace).toHaveCount(0);
        await scan(page, "A failed folder check");
      }
    );
  });

  test(`axe (${theme}): queued Skills, background progress and failed installs`, async () => {
    await withCaptureSession(
      { theme, fakeGitHub: true },
      async ({ page, github }) => {
        const names = ["notes", "pdf-tools", "slides"];
        const commit = github!.publish("acme/tools", {
          files: collectionFiles(names),
        });
        await findSkills(page, "acme/tools");
        for (const name of names)
          await page.getByRole("checkbox", { name }).check();
        const pending = gate();
        github!.pauseResponsesUntil(
          pending.waiting,
          commit.treeShaOf("pdf-tools")
        );
        try {
          await page.getByRole("button", { name: "Add 3 Skills" }).click();
          await expect(
            page.getByText("Downloaded", { exact: true })
          ).toBeVisible();
          await expect(
            page.getByText("Waiting", { exact: true })
          ).toBeVisible();
          await scan(page, "Downloaded, downloading and waiting Skills");
          await openSettings(page);
          await expect(
            page.getByRole("progressbar", { name: "Installing 3 Skills" })
          ).toBeVisible();
          await scan(page, "Progress in the top bar");
          await openLibrary(page);
          github!.simulateRateLimit();
        } finally {
          pending.release();
        }
        await expect(
          page.getByRole("button", { name: /^Try again: / })
        ).toBeVisible();
        await scan(page, "Skills that couldn't be added");
      }
    );
  });

  test(`axe (${theme}): each step of adding a Skill`, async () => {
    const sandbox = await createElectronSandbox();
    const github = await startFakeGitHub();
    const pending = gate();
    try {
      github.publish("acme/slides", { files: slidesFiles });
      const app = await sandbox.launch({
        env: environmentWithFakeGitHub(sandbox, github),
        preloads: ["-r", join(import.meta.dirname, "hold-install.cjs")],
      });
      const resume = () =>
        app.evaluate((electron) => electron.app.emit("resume-install"));
      const page = await app.firstWindow();
      await page.evaluate(
        (choice) => window.loadout.setAppearance(choice),
        theme
      );
      await expectTheme(page, theme);
      await findSkills(page, "acme/slides");
      await page.getByRole("checkbox", { name: "slides" }).check();
      const add = page.getByRole("button", { name: "Add 1 Skill" });
      await expect(add).toHaveAttribute("aria-disabled", "true");
      await scan(page, "Checking the folders");
      await resume();
      await expect(add).toBeEnabled();
      github.pauseResponsesUntil(pending.waiting);
      await add.press("Enter");
      await expect(add).toBeDisabled();
      await expect(add).toBeFocused();
      await resume();
      const row = page.getByRole("listitem", { name: "Adding slides" });
      await expect(
        row.getByRole("progressbar", { name: "Files downloaded for slides" })
      ).toHaveAttribute("max", "1");
      await scan(page, "Downloading a Skill");
      pending.release();
      await expect(row).toContainText("Saving to Library…");
      await scan(page, "Saving a Skill");
      await resume();
      await expect(row).toContainText("Almost done…");
      await scan(page, "Reading the Library again");
      await resume();
      await expect(libraryRow(page, "slides")).toBeVisible();
    } finally {
      pending.release();
      await Promise.all([sandbox.close(), github.close()]);
    }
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
        await expect(
          page.getByRole("heading", { name: "Set up Loadout" })
        ).toBeVisible();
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

  test(`axe (${theme}): update preferences and recovery from a failed save`, async () => {
    await withCaptureSession(
      {
        theme,
        width: 640,
        height: 480,
        zoom: 200,
        githubAccount: "signed-out",
      },
      async ({ page, userDataDir }) => {
        await openSettings(page);
        await expectTheme(page, theme);
        const frequency = page.getByRole("combobox", {
          name: "Check for new versions",
        });
        await expect(frequency).toHaveValue("daily");
        await scan(page, "Settings at 200%");

        // Block the first write after loading the default preferences.
        const blocked = join(userDataDir, "update-settings.json");
        await mkdir(blocked);
        await frequency.press("ArrowDown");
        const error = page.getByRole("alert");
        await expect(error).toContainText("Couldn't save update settings", {
          timeout: 10_000,
        });
        await expect(frequency).toBeFocused();
        await expect(frequency).toBeInViewport({ ratio: 1 });
        await expect(error).toBeInViewport();
        await expect(frequency).toHaveValue("daily");
        await scan(page, "Update preferences that failed to save");

        await removePath(blocked);
        await frequency.press("End");
        await expect(frequency).toHaveValue("manual");
        await expect(error).toBeHidden();
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("radio", { name: "Let me choose" })
        ).toBeFocused();
        await page.keyboard.press("ArrowRight");
        const install = page.getByRole("radio", { name: "Install it" });
        await expect(install).toBeChecked();
        await expect(install).toBeFocused();
        await scan(page, "Update preferences saved");
      }
    );
  });

  test(`axe (${theme}): failed zoom change in Settings`, async () => {
    await withCaptureSession(
      {
        theme,
        githubAccount: "signed-out",
        width: 640,
        height: 480,
        zoom: 250,
      },
      async ({ app, page }) => {
        await openSettings(page);
        await app.evaluate(({ BrowserWindow }, channel) => {
          const ipc = BrowserWindow.getAllWindows()[0]!.webContents.ipc;
          ipc.removeHandler(channel);
          ipc.handle(channel, () => ({
            ok: false,
            message: "Window unavailable.",
          }));
        }, loadoutBridgeChannels.changeZoom);
        const zoomIn = page.getByRole("button", { name: "Zoom in" });
        await zoomIn.press("Enter");
        const alert = page.getByRole("alert");
        await expect(alert).toContainText("Couldn't change zoom");
        await expect(alert).toBeInViewport({ ratio: 1 });
        await expect(zoomIn).toBeFocused();
        await expect(zoomIn).toBeInViewport({ ratio: 1 });
        await scan(page, "Failed zoom change");
      }
    );
  });

  test(`axe (${theme}): Settings and GitHub sign-in`, async () => {
    let approved = false;
    await withCaptureSession(
      { theme, githubAccount: "signed-out", isDeviceApproved: () => approved },
      async ({ page, githubRequests }) => {
        await openSettings(page);
        await expectTheme(page, theme);
        await expect(page.getByRole("radio", { name: theme })).toBeChecked();
        const signIn = page.getByRole("button", {
          name: "Sign in with GitHub",
        });
        await expect(signIn).toBeVisible();
        if (process.platform === "win32") {
          for (const name of [
            "Start Loadout with Windows",
            "Minimise to tray",
            "Close to tray",
          ])
            await expect(page.getByRole("switch", { name })).toBeVisible();
        }
        await scan(page, "Settings, signed out");
        await signIn.press("Enter");
        await expect
          .poll(() => githubRequests)
          .toContain("https://github.com/login/oauth/access_token");
        const dialog = page.getByRole("dialog", { name: "Sign in to GitHub" });
        await expect(dialog.and(page.locator("dialog:modal"))).toBeVisible();
        await expect(dialog).toContainText("WDJB-MJHT");
        await expect(
          dialog.getByRole("button", { name: "Copy code and open GitHub" })
        ).toBeFocused();
        await scan(page, "A one-time code");
        approved = true;
        await expect(dialog).toHaveCount(0);
        await expect(page.getByText("Signed in as @octocat")).toBeVisible();
        await scan(page, "Settings, signed in");
      }
    );
  });

  test(`axe (${theme}): signing in for a repository Loadout can't see`, async () => {
    let approved = false;
    await withCaptureSession(
      { theme, githubAccount: "signed-out", isDeviceApproved: () => approved },
      async ({ page, github, githubRequests }) => {
        github!.publish("acme/tools", { files: pdfToolsFiles, private: true });
        await findSkills(page, "acme/tools");
        const input = page.getByRole("textbox", { name: "GitHub repository" });
        await expect(input).toHaveAccessibleDescription(
          /can’t see acme\/tools.*sign in to GitHub.*check the spelling/
        );
        await expect(input).toBeFocused();
        await expectTheme(page, theme);
        await scan(page, "A repository that may be private");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        const signIn = page.getByRole("button", { name: "Sign in to GitHub" });
        await expect(signIn).toBeFocused();
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog", { name: "Sign in to GitHub" });
        await expect(dialog).toContainText("WDJB-MJHT");
        await scan(page, "Signing in over Add Skills");
        approved = true;
        await expect(
          page.getByRole("checkbox", { name: "pdf-tools" })
        ).toBeVisible();
        await expect(dialog).toHaveCount(0);
        await expect(input).toBeFocused();
        await scan(page, "A private repository after signing in");
        expect(
          githubRequests!.filter((url) => url.endsWith("/repos/acme/tools"))
        ).toHaveLength(2);
      }
    );
  });
}
