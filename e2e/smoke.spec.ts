import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { runHidden } from "../scripts/hidden-process";
import { filesIn } from "../src/core/testing/folder-files";
import {
  namedSkillFiles,
  collectionFiles,
  pdfToolsFiles,
  skillMarkdown,
} from "../src/core/testing/skill-fixtures";
import { isHeadlessLaunch } from "../src/main/headless-mode";
import {
  chooseFilter,
  checkForUpdates,
  disableTarget,
  dismissNotifications,
  findSkills,
  installSkill,
  installSkills,
  libraryRow,
  openLibrary,
  openSettings,
  openSkill,
  openTool,
  setSwitch,
  setTargetEnabled,
} from "./loadout-ui";
import { seedUnmanagedNotes } from "./profiles";
import {
  useElectronFixture,
  chooseUpdates,
  finishCooldown,
} from "./electron-fixture";

const fixture = useElectronFixture();
const { isolatedEnvironment, launchLoadout } = fixture;

// The filter's menu says how many there are of each, even while it is closed.
function countInFilter(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true, includeHidden: true });
}

test("@smoke opens the main window and lists Targets detected by the Core Engine over IPC", async () => {
  await fixture.sandbox.installClaudeCode();
  const skillsFolder = join(fixture.homeDir, ".claude", "skills");
  await mkdir(skillsFolder);

  const env = isolatedEnvironment();
  const app = await launchLoadout(env);
  const window = await app.firstWindow();
  await openSettings(window);

  if (
    isHeadlessLaunch({
      isPackaged: false,
      env,
      isPlaywright: true,
    })
  ) {
    const windowState = await app.evaluate(({ BrowserWindow }) => {
      const mainWindow = BrowserWindow.getAllWindows()[0];

      return {
        isVisible: mainWindow?.isVisible() ?? false,
        isFocused: mainWindow?.isFocused() ?? false,
      };
    });
    expect(windowState).toEqual({ isVisible: false, isFocused: false });
  }

  const tools = window.getByRole("region", { name: "AI tools" });
  await expect(tools.getByRole("switch")).toHaveCount(1);
  await expect(tools.getByText("Not installed")).toHaveCount(7);
  const opened = await app.evaluateHandle(({ shell }) => {
    const folders: string[] = [];
    shell.openPath = async (path) => {
      folders.push(path);

      return "";
    };

    return folders;
  });
  await tools
    .getByRole("button", { name: "Open folder for Claude Code" })
    .click();
  await expect.poll(() => opened.jsonValue()).toEqual([skillsFolder]);
});

test("@smoke sets up a first AI tool and Skill by keyboard, adding only on confirmation", async () => {
  await fixture.sandbox.installClaudeCode();
  fixture.github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const page = await (await launchLoadout()).firstWindow();

  function press(key: string) {
    return page.keyboard.press(key);
  }

  const claude = page.getByRole("checkbox", { name: "Claude Code" });
  await expect(claude).toBeVisible();
  await expect(claude).not.toBeChecked();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to main content" })
  ).toBeFocused();
  await press("Enter");
  await press("Tab");
  await expect(claude).toBeFocused();
  await press("Space");
  await expect(claude).toBeChecked();
  await press("Tab");
  await expect(page.getByRole("button", { name: "Next" })).toBeFocused();
  await press("Enter");
  await expect(
    page.getByRole("textbox", { name: "Where are your first Skills?" })
  ).toBeFocused();
  await page.keyboard.type("acme/pdf-tools");
  await press("Enter");
  const source = page.getByRole("textbox", { name: "GitHub repository" });
  await expect(source).toBeFocused();
  await expect(source).toHaveValue("acme/pdf-tools");
  const skill = page.getByRole("checkbox", { name: "pdf-tools" });
  await expect(skill).toBeVisible();
  await press("Tab");
  await expect(page.getByRole("button", { name: "Find Skills" })).toBeFocused();
  await press("Tab");
  await expect(skill).toBeFocused();
  await press("Space");
  await press("Tab");
  await expect(
    page.getByRole("button", { name: "2 files in pdf-tools" })
  ).toBeFocused();
  await press("Tab");
  const tool = page.getByRole("checkbox", { name: "Claude Code" });
  await expect(tool).toBeFocused();
  await expect(tool).not.toBeChecked();
  await press("Space");
  const installed = join(fixture.homeDir, ".claude", "skills");
  await expect(readdir(installed)).rejects.toMatchObject({ code: "ENOENT" });
  await press("Tab");
  const confirm = page.getByRole("button", { name: "Add 1 Skill" });
  await expect(confirm).toBeFocused();
  await expect(confirm).toBeEnabled();
  await press("Enter");
  await expect(libraryRow(page, "pdf-tools")).toContainText("Claude Code");
  await expect(
    page.getByRole("heading", { level: 1, name: "All Skills" })
  ).toBeFocused();
  expect(await readdir(installed)).toEqual(["pdf-tools"]);
});

test("@smoke hands a second launch over to the copy already running", async () => {
  await fixture.sandbox.installClaudeCode();
  const app = await launchLoadout();
  const page = await app.firstWindow();
  await setTargetEnabled(page, "Claude Code", true);
  const relaunched = app.evaluate(
    ({ app: desktop }) =>
      new Promise((resolve) => desktop.once("second-instance", resolve))
  );
  // Two copies sharing a profile would overwrite each other's changes.
  await runHidden(
    await app.evaluate(() => process.execPath),
    [
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      join(import.meta.dirname, "../out/main/index.js"),
      `--user-data-dir=${fixture.sandbox.root}`,
    ],
    10000,
    isolatedEnvironment()
  );
  await relaunched;
  expect(app.windows()).toHaveLength(1);
  await expect(
    page.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
});

test("@smoke checks on launch and refreshes an open Library after waking and regaining focus", async () => {
  const repository = "acme/tools";

  function publish(description: string) {
    fixture.github.publish(repository, {
      files: {
        "SKILL.md": skillMarkdown(
          `name: pdf-tools\ndescription: ${description}`
        ),
      },
    });
  }

  publish("Original.");
  await fixture.sandbox.installClaudeCode();
  const first = await launchLoadout();
  const window = await first.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, repository, "pdf-tools");
  await openSettings(window);
  await window
    .getByRole("combobox", { name: "Check for new versions" })
    .selectOption({ label: "Every 6 hours" });
  await chooseUpdates(window, "Install it");
  await first.close();

  publish("Updated on launch.");
  const app = await launchLoadout();
  const page = await app.firstWindow();
  const row = libraryRow(page, "pdf-tools");
  await expect(row.getByText("Updated on launch.")).toBeVisible();

  function afterSixHours(event: "resume" | "focus") {
    return app.evaluate(({ powerMonitor, BrowserWindow }, trigger) => {
      const now = Date.now() + 6 * 3_600_000;
      Date.now = () => now;

      if (trigger === "resume") {
        powerMonitor.emit("resume");
      } else {
        BrowserWindow.getAllWindows()[0]!.emit("focus");
      }
    }, event);
  }

  publish("Updated after sleep.");
  await afterSixHours("resume");
  await expect(row.getByText("Updated after sleep.")).toBeVisible();
  const copy = join(
    fixture.homeDir,
    ".claude",
    "skills",
    "pdf-tools",
    "SKILL.md"
  );
  await writeFile(copy, "My local edits");
  publish("Updated on focus.");
  await afterSixHours("focus");
  await expect(row.getByText("Updated on focus.")).toBeVisible();
  await expect(row).toContainText("Modified in Claude Code");
  expect(await readFile(copy, "utf8")).toBe("My local edits");
});

test("keeps a Target enabled after the app restarts", async () => {
  await fixture.sandbox.installClaudeCode();
  const firstRun = await launchLoadout();
  const firstWindow = await firstRun.firstWindow();
  await openSettings(firstWindow);

  await expect(
    firstWindow.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).not.toBeChecked();
  await setTargetEnabled(firstWindow, "Claude Code", true);
  await firstRun.close();
  const secondWindow = await (await launchLoadout()).firstWindow();
  await openSettings(secondWindow);

  await expect(
    secondWindow.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).toBeChecked();
});

test("@smoke adds a Skill from GitHub over IPC, keeps it after a restart and updates it", async () => {
  await fixture.sandbox.installClaudeCode();
  const content = skillMarkdown(
    "name: pdf-tools\ndescription: Fill in and merge PDF forms."
  );
  fixture.github.publish("acme/pdf-tools", {
    files: { "SKILL.md": content, "scripts/fill_form.py": "print('filling')" },
  });
  const firstRun = await launchLoadout();
  const first = await firstRun.firstWindow();
  await setTargetEnabled(first, "Claude Code", true);
  await findSkills(first, "acme/missing");
  const repository = first.getByRole("textbox", { name: "GitHub repository" });
  await expect(repository).toBeFocused();
  await expect(repository).toHaveAccessibleDescription(
    "Loadout can’t see acme/missing. Check the spelling."
  );
  await expect(first.getByRole("button", { name: /set up/i })).toHaveCount(0);
  await repository.fill("acme/pdf-tools");
  await repository.press("Enter");
  const skill = first.getByRole("checkbox", { name: "pdf-tools" });
  await expect(skill).toHaveAccessibleDescription(
    /AI tools may run its 1 script/
  );
  await skill.check();
  await first.getByRole("checkbox", { name: "Claude Code" }).check();
  await first.getByRole("button", { name: "Add 1 Skill" }).click();
  await expect(libraryRow(first, "pdf-tools")).toContainText("Claude Code");
  const placed = join(fixture.homeDir, ".claude", "skills", "pdf-tools");
  expect((await lstat(placed)).isDirectory()).toBe(true);

  function placedSkill() {
    return readFile(join(placed, "SKILL.md"), "utf8");
  }

  expect(await placedSkill()).toBe(content);
  await firstRun.close();

  const secondRun = await launchLoadout();
  const second = await secondRun.firstWindow();
  const installed = await openSkill(second, "pdf-tools");
  await expect(
    installed.getByRole("link", { name: /^acme\/pdf-tools on GitHub/ })
  ).toBeVisible();
  await expect(
    installed.getByRole("switch", { name: "Claude Code" })
  ).toBeChecked();
  // The scheduled check on launch covered the original revision.
  await finishCooldown(secondRun);

  function revise(description: string) {
    const revision = skillMarkdown(
      `name: pdf-tools\ndescription: ${description}`
    );
    fixture.github.publish("acme/pdf-tools", {
      files: { "SKILL.md": revision },
    });

    return revision;
  }

  const updated = revise("Updated PDF instructions.");
  await checkForUpdates(second);
  await second.getByRole("button", { name: "Update pdf-tools" }).click();
  await expect(
    second.getByRole("heading", { name: "Everything is up to date" })
  ).toBeVisible();
  expect(await placedSkill()).toBe(updated);

  await disableTarget(second, "Claude Code", "keep files");
  expect(await placedSkill()).toBe(updated);
  const latest = revise("New PDF instructions.");
  await finishCooldown(secondRun);
  await checkForUpdates(second);
  await second.getByRole("button", { name: "Update pdf-tools" }).click();
  await openLibrary(second);
  await expect(libraryRow(second, "pdf-tools")).toContainText(
    "New PDF instructions."
  );
  expect(await placedSkill()).toBe(updated);
  await setTargetEnabled(second, "Claude Code", true);
  expect(await placedSkill()).toBe(latest);
});

test("@smoke turns a Skill off and on in a Target, lists Unmanaged Skills, and removes the Skill from the Library over IPC", async () => {
  const skillsFolder = join(fixture.homeDir, ".claude", "skills");
  await seedUnmanagedNotes(skillsFolder);
  fixture.github.publish("acme/pdf-tools", {
    files: {
      "SKILL.md": skillMarkdown(
        "name: pdf-tools\ndescription: Fill in and merge PDF forms."
      ),
    },
  });
  const window = await (await launchLoadout()).firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkill(window, "acme/pdf-tools", "pdf-tools");
  const unmanaged = window
    .getByRole("region", { name: "Added outside Loadout" })
    .getByRole("listitem", { name: /^notes/ });
  await expect(unmanaged).toContainText("Claude Code");
  const skill = await openSkill(window, "pdf-tools");
  await setSwitch(skill, "Claude Code", false);
  expect((await readdir(skillsFolder)).toSorted()).toEqual(["notes"]);
  await setSwitch(skill, "Claude Code", true);
  expect((await readdir(skillsFolder)).toSorted()).toEqual([
    "notes",
    "pdf-tools",
  ]);

  await skill.getByRole("button", { name: /^Remove from Library/ }).click();
  await window
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove from Library" })
    .click();
  await expect(skill).toHaveCount(0);
  await expect(unmanaged).toBeVisible();
  expect(await readdir(skillsFolder)).toEqual(["notes"]);
});

test("@smoke gives a second AI tool one repository's Skills, takes it back, and catches up with a later Skill over IPC", async () => {
  await fixture.sandbox.installClaudeCode();
  await fixture.sandbox.installCursor();
  const cursor = join(fixture.homeDir, ".cursor", "skills");
  await seedUnmanagedNotes(cursor);
  fixture.github.publish("acme/tools", {
    files: collectionFiles(["alpha", "notes"]),
  });
  fixture.github.publish("acme/later", { files: namedSkillFiles("later") });
  let app = await launchLoadout();
  let window = await app.firstWindow();
  await setTargetEnabled(window, "Claude Code", true);
  await installSkills(window, "acme/tools", ["alpha", "notes"]);
  await setTargetEnabled(window, "Cursor", true);
  await openTool(window, "Cursor");
  const question = window.getByRole("heading", {
    name: "Which Skills should Cursor get?",
  });
  await expect(question).toBeVisible();
  await expect(window.getByRole("radio", { checked: true })).toHaveCount(0);

  async function answer() {
    await window
      .getByRole("radio", { name: /^Everything from some repositories/ })
      .check();
    await window.getByRole("checkbox", { name: /^acme\/tools/ }).check();
    // Cursor already has its own notes.
    await window.getByRole("button", { name: "Continue" }).click();
  }

  const notifications = window.getByRole("region", { name: "Notifications" });
  await answer();
  await expect(
    notifications.getByText("Turned on alpha in Cursor.")
  ).toBeVisible();
  await expect(countInFilter(window, "On 1")).toBeAttached();
  await window.getByRole("button", { name: /^Undo/ }).click();
  await expect(question).toBeVisible();
  expect(await readdir(cursor)).toEqual(["notes"]);

  await answer();
  const own = window.getByRole("region", {
    name: /its own version of 1 Skill/,
  });
  await own.getByRole("radio", { name: "Replace it" }).check();
  await own.getByRole("button", { name: "Replace 1 folder" }).click();
  await expect(
    notifications.getByText("Turned on notes in Cursor.")
  ).toBeVisible();
  expect(await filesIn(cursor)).toEqual(collectionFiles(["alpha", "notes"]));

  await dismissNotifications(window);
  await findSkills(window, "acme/later");
  await window.getByRole("checkbox", { name: "later" }).check();
  await window.getByRole("checkbox", { name: "Claude Code" }).check();
  await window.getByRole("button", { name: "Add 1 Skill" }).click();
  await expect(libraryRow(window, "later")).toContainText("Claude Code");
  await app.close();
  app = await launchLoadout();
  window = await app.firstWindow();
  await openTool(window, "Cursor");
  await chooseFilter(window, "Off 1");
  await window.getByRole("switch", { name: "later in Cursor" }).click();
  await expect(countInFilter(window, "On 3")).toBeAttached();
  expect((await readdir(cursor)).toSorted()).toEqual([
    "alpha",
    "later",
    "notes",
  ]);
});
