import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import { filesIn, removePath } from "../src/core/testing/folder-files";
import { gate } from "../src/core/testing/gate";
import {
  namedSkillFiles,
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { loadoutBridgeChannels } from "../src/shared/loadout-bridge";
import { createElectronSandbox } from "./electron";
import {
  checkForUpdates,
  expandSkillRow,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  openTargets,
  regainFocus,
  setTargetEnabled,
  showScreen,
  waitForFontsAndFrame,
} from "./loadout-ui";
import {
  environmentWithFakeGitHub,
  modifyPdfTools,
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

async function submitRepository(input: Locator, repository: string) {
  await input.fill(repository);
  await input.press("Enter");
}

async function expectCopyControlFits(page: Page, layout: "row" | "stack") {
  await waitForFontsAndFrame(page);
  const control = page.locator(".github-code");
  const copy = page.getByRole("button", { name: "Copy code" });
  const frame = (await control.boundingBox())!;
  const button = (await copy.boundingBox())!;
  // The button should fill its edge of the control up to the 1px border.
  if (layout === "row") {
    expect(button.y - frame.y).toBeCloseTo(1, 0);
    expect(frame.height - button.height).toBeCloseTo(2, 0);
  } else {
    expect(button.x - frame.x).toBeCloseTo(1, 0);
    expect(frame.width - button.width).toBeCloseTo(2, 0);
  }
  for (const element of [page.locator(".github-panel"), control]) {
    expect(
      await element.evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(1);
  }
}

async function expectAboveNotices(page: Page, button: Locator) {
  await waitForFontsAndFrame(page);
  const notices = page.getByRole("region", { name: "Notifications" });
  const action = (await button.boundingBox())!;
  expect(action.y).toBeGreaterThanOrEqual(
    (await page.getByRole("main").boundingBox())!.y - 1
  );
  expect(action.y + action.height).toBeLessThanOrEqual(
    (await notices.boundingBox())!.y + 1
  );
}

for (const theme of ["light", "dark"] as const) {
  test(`axe (${theme}): compact Library with an available update and cooldown`, async () => {
    await withCaptureSession(
      { width: 640, height: 480, zoom: 125, theme, fakeGitHub: true },
      async ({ page, github }) => {
        const repository = "acme/" + "presentation-tools-".repeat(5) + "docs";
        github!.publish(repository, { files: slidesFiles });
        const row = await installSkill(page, repository, "slides");
        github!.publish(repository, { files: namedSkillFiles("slides") });
        await checkForUpdates(page);
        await expectTheme(page, theme);
        const notice = page.getByRole("region", { name: "Notifications" });
        await expect(notice).toContainText("1 update available.");
        await notice.hover();
        await expect(
          page.getByRole("button", { name: /^Check again at / })
        ).toBeDisabled();
        const update = row.getByRole("button", { name: "Update slides" });
        await expect(update).toHaveAccessibleDescription("Update available");
        await row.getByRole("link", { name: /slides/ }).press("Tab");
        await expect(update).toBeFocused();
        await scan(page, "Focused Update with a check result");
        await update.click({ trial: true });
        await expect(notice).toBeVisible();
        const group = page.getByRole("button", {
          name: new RegExp("^" + repository),
        });
        const expandedHeight = (await group.boundingBox())!.height;
        await group.press("Space");
        await expect(group).toBeFocused();
        await expect(group).toHaveAccessibleName(
          repository + " 1 Skill 1 update"
        );
        await expect(row).toBeHidden();
        expect((await group.boundingBox())!.height).toBeCloseTo(expandedHeight);
        for (const area of [page.getByRole("main"), group]) {
          expect(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth)
          ).toBeLessThanOrEqual(1);
        }
        await scan(page, "Collapsed repository with an update");
      }
    );
  });

  test(`axe (${theme}): GitHub approval actions stay above the Library rate limit notice`, async () => {
    let approved = false;
    await withCaptureSession(
      { theme, githubAccount: "signed-out", isDeviceApproved: () => approved },
      async ({ page, github }) => {
        github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
        await installSkill(page, "acme/pdf-tools", "pdf-tools");
        github!.simulateRateLimit(3600);
        await checkForUpdates(page);
        await page
          .getByRole("button", { name: "Sign in with GitHub" })
          .press("Enter");
        const open = page.getByRole("button", {
          name: "Open GitHub in browser",
        });
        await expect(open).toBeVisible();
        const notices = page.getByRole("region", { name: "Notifications" });
        await expectAboveNotices(page, open);
        // Resume the same code from the notice with Settings scrolled back up.
        await page.getByRole("main").evaluate((main) => main.scrollTo(0, 0));
        await openLibrary(page);
        await notices
          .getByRole("button", { name: "Sign in with GitHub" })
          .press("Enter");
        await expectAboveNotices(page, open);
        await open.click({ trial: true });
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("button", { name: "Cancel" })
        ).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("button", { name: "Copy code" })
        ).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(open).toBeFocused();
        approved = true;
        const back = page.getByRole("button", { name: "Return to Library" });
        await expect(back).toBeFocused();
        const retry = notices.getByRole("button", {
          name: "Retry",
          exact: true,
        });
        await expect(retry).toBeEnabled();
        await expectAboveNotices(page, back);
        await scan(page, "Return to Library after GitHub sign-in");
        await back.press("Enter");
        await expect(
          page.getByRole("heading", { name: "Library" })
        ).toBeFocused();
        await expect(retry).toBeEnabled();
      }
    );
  });

  test(`axe (${theme}): detected AI tools and Skills Folder disclosures`, async () => {
    await withCaptureSession(
      { theme, width: 640, height: 480, zoom: 200, fakeGitHub: true },
      async ({ page, homeDir, github }) => {
        await openTargets(page);
        await expectTheme(page, theme);
        const others = page.getByRole("button", {
          name: /Other supported AI tools/,
        });
        await expect(others).toHaveAttribute("aria-expanded", "true");
        await expect(others).toHaveAccessibleName(
          "Other supported AI tools 8 not detected"
        );
        await expect(page.getByText(/No supported AI tools/)).toBeVisible();
        await scan(page, "No detected AI tools");

        await others.press("Space");
        await mkdir(join(homeDir, ".codex"));
        await regainFocus(page);
        const codex = page.getByRole("switch", {
          name: "Manage Skills for OpenAI Codex",
        });
        await expect(codex).toHaveAccessibleDescription(
          /Shared folder Skills installed for OpenAI Codex are also visible to Cursor/
        );
        await expect(others).toHaveAttribute("aria-expanded", "false");
        await scan(
          page,
          "Shared Skills Folder and collapsed supported AI tools"
        );

        await page
          .getByRole("button", { name: "Full path for OpenAI Codex" })
          .press("Enter");
        await others.press("Enter");
        await page
          .getByRole("button", { name: "Full path for Claude Code" })
          .press("Space");
        await expect(
          page.getByRole("button", { name: /^Short path for /, expanded: true })
        ).toHaveCount(2);
        await scan(page, "Full paths in both groups");

        await setTargetEnabled(page, "OpenAI Codex", true);
        github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
        const row = await installSkill(page, "acme/pdf-tools", "pdf-tools");
        await modifyPdfTools(join(homeDir, ".agents", "skills"));
        await regainFocus(page);
        await expandSkillRow(row);
        await expect(row.getByText(/also visible to Cursor/)).toBeVisible();
        await expect(
          row.getByRole("switch", { name: "OpenAI Codex — pdf-tools" })
        ).toHaveAccessibleDescription(/Modified .*also visible to Cursor/);
        await scan(page, "Modified copy in a shared Skills Folder");
      }
    );
  });
}

test("clicking the browser action after scrolling still opens GitHub", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      githubAccount: "signed-out",
      isDeviceApproved: () => false,
    },
    async ({ page, app }) => {
      await app.evaluate(({ shell }) => {
        shell.openExternal = async (url) => {
          if (url !== "https://github.com/login/device")
            throw new Error("Unexpected URL");
        };
      });
      await openSettings(page);
      await page.getByRole("button", { name: "Sign in with GitHub" }).click();
      const open = page.getByRole("button", { name: "Open GitHub in browser" });
      await expect(open).toBeVisible();
      // Leave the button visible but scroll the end of the panel out of view.
      await page.getByRole("main").evaluate((main) => main.scrollBy(0, -48));
      await open.click();
      await expect(
        page.getByText("Enter the code in your browser.")
      ).toBeVisible();
    }
  );
});

test("the focused GitHub browser action fits above a notice at maximum zoom", async () => {
  await withCaptureSession(
    {
      width: 640,
      height: 480,
      zoom: 500,
      githubAccount: "signed-out",
      isDeviceApproved: () => false,
    },
    async ({ page, app }) => {
      await app.evaluate(({ clipboard }) => {
        clipboard.writeText = () => {
          throw new Error("Clipboard busy");
        };
      });
      await openSettings(page);
      await page
        .getByRole("button", { name: "Sign in with GitHub" })
        .press("Enter");
      const copy = page.getByRole("button", { name: "Copy code" });
      await expect(copy).toBeFocused();
      await expectCopyControlFits(page, "stack");
      await page.keyboard.press("Enter");
      const notices = page.getByRole("region", { name: "Notifications" });
      await expect(notices).toContainText(
        "Select the code to copy it manually."
      );
      await page.keyboard.press("Tab");
      const open = page.getByRole("button", { name: "Open GitHub in browser" });
      await expect(open).toBeFocused();
      await expectAboveNotices(page, open);
    }
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`axe (${theme}): disable Target file choices, changed count and cleanup report`, async () => {
    const sandbox = await createElectronSandbox();
    const github = await startFakeGitHub();
    try {
      const engine = await seedLibrary(sandbox, github);
      await engine.setAppearance(theme);
      const slides = { skillName: "slides", targetId: "claude-code" } as const;
      await engine.setSkillActiveInTarget({ ...slides, active: false });
      const app = await sandbox.launch({
        env: environmentWithFakeGitHub(sandbox, github),
      });
      const page = await app.firstWindow();
      await expectTheme(page, theme);
      await openTargets(page);
      const trigger = page.getByRole("switch", {
        name: "Manage Skills for Claude Code",
      });
      await trigger.press("Space");
      const dialog = page.getByRole("alertdialog", {
        name: "Stop managing Skills for Claude Code?",
      });
      await expect(dialog.and(page.locator("dialog:modal"))).toBeVisible();
      await expect(dialog).toHaveAccessibleDescription(
        /1 Skill for Claude Code.*Library stays intact/
      );
      const choices = dialog.getByRole("radiogroup", {
        name: "What happens to the files?",
      });
      const keep = choices.getByRole("radio", { name: "Keep all files" });
      const remove = choices.getByRole("radio", {
        name: "Delete unchanged copies",
      });
      await expect(keep).toBeFocused();
      await expect(keep).toBeChecked();
      await expect(keep).toHaveAccessibleDescription(
        /leave the Claude Code Skills Folder/
      );
      await expect(
        dialog.getByRole("button", { name: "Stop and keep files" })
      ).toBeVisible();
      await scan(page, "Stop and keep files");

      await page.keyboard.press("ArrowDown");
      await expect(remove).toBeFocused();
      await expect(remove).toBeChecked();
      await expect(keep).not.toBeChecked();
      await expect(remove).toHaveAccessibleDescription(
        /Modified copies and Unmanaged Skills stay/
      );
      const confirm = dialog.getByRole("button", {
        name: "Stop and delete unchanged copies",
      });
      await expect(confirm).toBeVisible();
      await scan(page, "Stop and delete unchanged copies");

      // Another installation finishes while the user is deciding.
      await page.evaluate(
        (skill) =>
          window.loadout.setSkillActiveInTarget({ ...skill, active: true }),
        slides
      );
      await confirm.press("Enter");
      await expect(page.getByRole("alert")).toContainText(
        "Managed Skills changed"
      );
      await expect(trigger).toBeChecked();
      await expect(trigger).toBeFocused();
      await scan(page, "Disable rejected after a change to Managed Skills");

      await page.keyboard.press("Space");
      await expect(dialog).toHaveAccessibleDescription(
        /2 Skills for Claude Code/
      );
      await expect(keep).toBeFocused();
      await expect(keep).toBeChecked();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Shift+Tab");
      await expect(confirm).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(trigger).not.toBeChecked();
      await expect(trigger).toBeFocused();
      const notices = page.getByRole("region", { name: "Notifications" });
      await expect(notices.getByRole("status")).toContainText(
        "Loadout stopped managing Skills for Claude Code and removed 1 Managed Skill"
      );
      await trigger.click({ trial: true });
      await scan(page, "Stopped managing Skills with a Modified copy retained");
    } finally {
      await Promise.all([sandbox.close(), github.close()]);
    }
  });

  test(`axe (${theme}): Library, confirmations, notifications and Targets`, async () => {
    const sandbox = await createElectronSandbox();
    const github = await startFakeGitHub();
    try {
      const engine = await seedLibrary(sandbox, github);
      await engine.setAppearance(theme);
      // OpenCode and GitHub Copilot share a Skills Folder, pausing both.
      const shared = join(sandbox.homeDir, ".copilot");
      await mkdir(shared);
      const app = await sandbox.launch({
        env: {
          ...environmentWithFakeGitHub(sandbox, github),
          OPENCODE_CONFIG_DIR: shared,
        },
      });
      const page = await app.firstWindow();
      const pdf = libraryRow(page, "pdf-tools");
      const slides = libraryRow(page, "slides");
      await expect(pdf).toBeVisible();
      await expect(slides).toBeVisible();
      await expectTheme(page, theme);
      const group = page.getByRole("button", { name: /^acme\/pdf-tools/ });
      await expect(group).toHaveAttribute("aria-expanded", "true");
      await scan(page, "Populated Library with expanded repositories");
      await page
        .getByRole("button", { name: "Collapse groups" })
        .press("Enter");
      await expect(group).toHaveAttribute("aria-expanded", "false");
      await expect(group).toHaveAccessibleName(
        "acme/pdf-tools 1 Skill 1 needs attention"
      );
      await expect(pdf).toBeHidden();
      await expect(slides).toBeHidden();
      await scan(page, "Collapsed repositories with Drift");

      const unmanaged = page.getByRole("region", { name: "Unmanaged Skills" });
      await page.getByRole("button", { name: "Updates available 0" }).click();
      await expect(
        page.getByRole("heading", {
          name: "No managed Skills match your filters",
        })
      ).toBeVisible();
      await expect(unmanaged).toContainText("outside your Library search");
      await scan(page, "No managed Skills under the selected filters");

      await page.getByRole("button", { name: /Needs attention/ }).click();
      await expect(slides).toBeHidden();
      await expect(pdf).toBeVisible();
      await scan(page, "Filtered Library");
      await page
        .getByRole("searchbox", { name: "Search managed Skills" })
        .fill("slides");
      await expect(
        page.getByRole("heading", { name: "No managed Skills match “slides”" })
      ).toBeVisible();
      await expect(unmanaged).toContainText("notes");
      await scan(page, "No matching managed Skills");

      await page.getByRole("button", { name: "Clear filters" }).click();
      await expandSkillRow(pdf);
      const copies = pdf.getByRole("group", { name: "Active in" });
      const modified = copies.getByRole("switch", { name: "Claude Code" });
      await expect(modified).toHaveAccessibleDescription("Modified");
      await expect(
        copies.getByRole("switch", { name: "Cursor" })
      ).toHaveAccessibleDescription("Missing");
      await expect(unmanaged).toContainText("notes");
      await scan(
        page,
        "Expanded Managed Skill with Drift and Unmanaged Skills"
      );

      await scanConfirmation(
        modified,
        "Claude Code's copy of pdf-tools has changes made outside Loadout",
        { key: "Space" }
      );
      await expect(modified).toBeChecked();
      await scanConfirmation(
        pdf.getByRole("button", {
          name: "Discard changes to pdf-tools in Claude Code",
        }),
        "Discard the changes to Claude Code's copy of pdf-tools?"
      );
      await scanConfirmation(
        pdf.getByRole("button", { name: /Remove from Library.*pdf-tools/ }),
        "Remove pdf-tools from your Library?"
      );
      await scanConfirmation(
        unmanaged.getByRole("button", {
          name: "Remove notes from Claude Code",
        }),
        "Remove notes from Claude Code?"
      );

      github.publish("acme/notes", { files: namedSkillFiles("notes") });
      await page.getByRole("button", { name: "Add Skill" }).click();
      await submitRepository(
        page.getByRole("textbox", { name: "GitHub repository" }),
        "acme/notes"
      );

      await expect(
        page.getByRole("checkbox", { name: "Claude Code", exact: true })
      ).toBeChecked();
      await page.getByRole("button", { name: "Review folders" }).click();
      const replace = page.getByRole("checkbox", {
        name: "notes, replace in Claude Code",
      });
      await expect(replace).not.toBeChecked();
      await scan(page, "Keep an existing Skill");
      await replace.check();
      await expect(
        page.getByRole("button", { name: "Install and replace 1 folder" })
      ).toBeVisible();
      await scan(page, "Replace a single folder");
      await page.getByRole("button", { name: "Cancel" }).click();

      const drafts = join(sandbox.homeDir, ".claude", "skills", "drafts");
      await mkdir(drafts);
      await writeFile(join(drafts, "notes.md"), "not a Skill");
      github.publish("acme/drafts", { files: namedSkillFiles("drafts") });
      await page.getByRole("button", { name: "Add Skill" }).click();
      await submitRepository(
        page.getByRole("textbox", { name: "GitHub repository" }),
        "acme/drafts"
      );
      await page.getByRole("button", { name: "Review folders" }).click();
      await expect(
        page.getByRole("heading", { name: "This copy can't be installed" })
      ).toBeVisible();
      await expect(page.getByRole("checkbox")).toHaveCount(0);
      await scan(page, "A copy that can't be installed");
      await page.getByRole("button", { name: "Cancel" }).click();

      github.simulateRateLimit(3600);
      await page
        .getByRole("button", { name: "Check for Updates" })
        .press("Enter");
      const notifications = page.getByRole("region", { name: "Notifications" });
      await expect(
        notifications.getByRole("button", { name: "Sign in with GitHub" })
      ).toBeVisible();
      await scan(page, "GitHub rate limit toast");
      await notifications
        .getByRole("button", { name: /^Dismiss notification/ })
        .click();

      await openTargets(page);
      await expect(
        page.getByRole("switch", { name: "Manage Skills for Claude Code" })
      ).toBeChecked();
      const detected = page.getByRole("region", {
        name: "Detected on this computer",
      });
      await expect(
        detected.getByText("Paused", { exact: true }).filter({ visible: true })
      ).toHaveCount(2);
      await scan(page, "Detected and paused AI tools");
      const actions = page.getByRole("button", {
        name: "More actions for Claude Code",
      });
      await actions.press("Enter");
      const cleanup = page.getByRole("menuitem", {
        name: "Remove all Managed Skills",
      });
      await expect(cleanup).toBeFocused();
      await scan(page, "AI tool actions menu");
      await scanConfirmation(
        cleanup,
        "Remove all Managed Skills from Claude Code?",
        { returnFocus: actions }
      );
    } finally {
      await Promise.all([sandbox.close(), github.close()]);
    }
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
      await openTargets(page);
      await expect(
        page.getByRole("listitem", { name: "Cursor" })
      ).toContainText("0 of 3 Managed Skills");
      await scan(page, "AI tool without most of the Library");

      await page
        .getByRole("button", { name: "Choose Skills for Cursor" })
        .press("Enter");
      const question = page.getByRole("alertdialog", {
        name: "Which Skills should Cursor get?",
      });
      await expect(question.and(page.locator("dialog:modal"))).toBeVisible();
      await expect(
        question.getByRole("button", { name: "Save" })
      ).toBeDisabled();
      await scan(page, "Which Skills, before an answer");
      await question
        .getByRole("radio", { name: "Everything from some repositories" })
        .check();
      await question
        .getByRole("checkbox", { name: /^acme\/pdf-tools/ })
        .check();
      await scan(page, "Which Skills, with a repository chosen");
      await question.getByRole("radio", { name: "Every Skill" }).check();
      await question.getByRole("button", { name: "Turn on 3 Skills" }).click();

      const own = page.getByRole("alertdialog", {
        name: "Cursor already has its own versions of 2 Skills",
      });
      await own
        .getByRole("checkbox", { name: "notes, replace in Cursor" })
        .check();
      await expect(
        own.getByRole("button", { name: "Replace 1 folder" })
      ).toBeVisible();
      await scan(page, "Skills to replace in an AI tool");
      await own.getByRole("button", { name: "Keep them all" }).click();
      await expect(
        page.getByRole("listitem", { name: "Cursor" })
      ).toContainText("New Skills turn on here too.");
      await scan(page, "AI tool with a saved answer");

      await openLibrary(page);
      await page
        .getByRole("combobox", { name: "Filter by AI tool" })
        .selectOption("cursor");
      await page.getByRole("button", { name: "Not active 2" }).click();
      await expect(
        page.getByRole("button", {
          name: "Turn on 1 from acme/notes in Cursor",
        })
      ).toBeVisible();
      await scan(page, "Skills that aren't active in an AI tool");

      github.publish("acme/slides", { files: slidesFiles });
      await page.getByRole("button", { name: "Add Skill" }).click();
      await submitRepository(
        page.getByRole("textbox", { name: "GitHub repository" }),
        "acme/slides"
      );
      await expect(
        page.getByText("Cursor gets new Skills from acme/slides.")
      ).toBeVisible();
      await scan(page, "Add Skill following a saved answer");
    } finally {
      await Promise.all([sandbox.close(), github.close()]);
    }
  });

  test(`axe (${theme}): Drift recovery at 200% zoom`, async () => {
    const sandbox = await createElectronSandbox();
    const github = await startFakeGitHub();
    try {
      const engine = await seedLibrary(sandbox, github);
      await engine.setAppearance(theme);
      const app = await sandbox.launch({
        env: {
          ...environmentWithFakeGitHub(sandbox, github),
          LOADOUT_WINDOW_WIDTH: "640",
          LOADOUT_WINDOW_HEIGHT: "480",
        },
        switches: ["--force-device-scale-factor=1"],
      });
      const page = await app.firstWindow();
      const row = libraryRow(page, "pdf-tools");
      await expect(row).toBeVisible();
      await expectTheme(page, theme);
      const native = await app.browserWindow(page);
      await native.evaluate((win) => win.webContents.setZoomFactor(2));
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(320);
      await row
        .getByRole("button", { name: "Expand pdf-tools" })
        .press("Enter");
      const restore = row.getByRole("button", {
        name: "Restore pdf-tools in Cursor",
      });
      await expect(restore).toBeVisible();
      await scan(page, "Modified and Missing warnings at high zoom");

      // A local copy reappears after Loadout last checked the folder.
      const cursor = join(sandbox.homeDir, ".cursor", "skills", "pdf-tools");
      await mkdir(cursor);
      await writeFile(join(cursor, "SKILL.md"), "Edited locally");
      await restore.press("Enter");
      await expect(page.getByRole("alert")).toContainText(
        "Loadout couldn't restore pdf-tools in Cursor"
      );
      const disclosure = row.getByRole("button", {
        name: "Collapse pdf-tools",
      });
      await expect(disclosure).toBeFocused();
      const discard = row.getByRole("button", {
        name: "Discard changes to pdf-tools in Cursor",
      });
      await expect(discard).toBeVisible();
      await scan(page, "Restore protected a new local edit");
      await scanConfirmation(
        discard,
        "Discard the changes to Cursor's copy of pdf-tools?"
      );
      await page.keyboard.press("Tab");
      await expect(
        row.getByRole("button", {
          name: "Keep local copy of pdf-tools in Cursor",
        })
      ).toBeFocused();
      await page.keyboard.press("Space");
      await expect(page.getByRole("status")).toHaveText(
        "Kept the local copy of pdf-tools in Cursor as an Unmanaged Skill."
      );
      await expect(disclosure).toBeFocused();
      await expectAboveNotices(page, disclosure);
      await scan(page, "Kept local copy notification and remaining warning");
    } finally {
      await Promise.all([sandbox.close(), github.close()]);
    }
  });

  test(`axe (${theme}): empty Library and Add Skill`, async () => {
    await withCaptureSession(
      { theme, fakeGitHub: true },
      async ({ app, page, github, homeDir }) => {
        github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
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
        const add = page.getByRole("button", { name: "Add to Library" });
        await expect(add).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Choose AI Tools" })
        ).toBeVisible();
        await expectTheme(page, theme);
        await scan(page, "Empty Library");

        await add.click();
        const input = page.getByRole("textbox", { name: "GitHub repository" });
        await expect(input).toBeFocused();
        await scan(page, "Add Skill input");
        await submitRepository(input, "acme/missing");
        await expect(page.getByRole("alert")).toContainText("acme/missing");
        await scan(page, "Source error");

        github!.publish("acme/rejected", {
          files: {
            "notes/SKILL.md": skillMarkdown("name: notes"),
            "slides/SKILL.md": skillMarkdown("name: slides"),
          },
        });
        await submitRepository(input, "acme/rejected");
        await expect(
          page.getByRole("region", { name: "Folders Loadout can't install" })
        ).toContainText("notes");
        await expect(
          page.getByRole("heading", { name: "Add Skill" })
        ).toBeFocused();
        await expect(page.locator('[aria-current="step"]')).toHaveCount(0);
        await expect(
          page.getByText(/Choose which AI tools get a copy/)
        ).toHaveCount(0);
        await scan(page, "No Skills available to add");
        await page.getByRole("button", { name: "Cancel" }).click();
        await add.click();
        await submitRepository(input, "acme/pdf-tools");
        await expect(
          page.getByRole("region", { name: "pdf-tools" })
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "Library only" })
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Choose AI Tools" })
        ).toBeVisible();
        await scan(page, "Library-only Skill preview");

        const review = page.getByRole("button", {
          name: "Review installation",
        });
        await review.click();
        await expect(
          page.getByRole("heading", { name: "Save to your Library" })
        ).toBeFocused();
        await expect(add).toBeEnabled();
        await scan(page, "Library only");
        await page.getByRole("button", { name: "Cancel" }).click();
        await add.click();
        await submitRepository(input, "acme/collection");
        const selectAll = page.getByRole("checkbox", {
          name: "Select all Skills",
        });
        await expect(selectAll).toBeVisible();
        const folders = page.getByRole("radiogroup", { name: "pdf-tools" });
        await expect(folders).toHaveAccessibleDescription(
          "Choose one folder or skip this Skill"
        );
        await expect(
          page.getByRole("region", { name: "Folders Loadout can't install" })
        ).toContainText("broken");
        await expect(folders.getByRole("radio", { checked: true })).toHaveCount(
          0
        );
        await scan(
          page,
          "Competing folders with no choice and a rejected folder"
        );
        const stable = folders.getByRole("radio", { name: /^stable\// });
        await stable.press("Space");
        await expect(stable).toBeChecked();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await expect(
          folders.getByText("SKILL.md").filter({ visible: true })
        ).toBeVisible();
        await scan(page, "Selected folder with expanded files");
        const skip = folders.getByRole("radio", { name: "Skip pdf-tools" });
        await skip.check();
        await selectAll.press("Space");
        await expect(selectAll).toBeFocused();
        await expect(selectAll).toBeChecked();
        await expect(skip).toBeChecked();
        await expect(
          page.getByRole("checkbox", { name: "slides" })
        ).toBeChecked();
        await expect(
          page.getByRole("checkbox", { name: "notes" })
        ).toBeChecked();
        await expect(review).toBeEnabled();
        const slides = page.getByRole("listitem", {
          name: "slides",
          exact: true,
        });
        await slides.getByText("3 files").press("Enter");
        await expect(slides.getByText("design/slides")).toBeVisible();
        await scan(page, "Selected Skills with an expanded repository folder");
        const notes = page.getByRole("listitem", {
          name: "notes",
          exact: true,
        });
        const scripts = notes.getByRole("list", { name: "Scripts" });
        const warning = notes
          .locator("summary")
          .filter({ hasText: "AI tools may run" });
        await expect(warning).toHaveAccessibleName(
          "AI tools may run 2 scripts on your computer (notes)"
        );
        await expect(
          slides.locator("summary").filter({ hasText: "AI tools may run" })
        ).toHaveAccessibleName(
          "AI tools may run 2 scripts on your computer (slides)"
        );
        await expect(scripts).toBeHidden();
        await notes.getByRole("checkbox").press("Tab");
        await expect(notes.getByText("3 files")).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(warning).toBeFocused();
        await warning.press("Enter");
        await expect(warning).toBeFocused();
        await expect(scripts.getByRole("listitem")).toHaveText([
          "scripts/collect.py",
          "scripts/format.sh",
        ]);
        await expect(notes.getByRole("checkbox")).toBeChecked();
        await scan(page, "Expanded script warning for one Skill");
        await warning.press("Space");
        await expect(scripts).toBeHidden();
        await expect(slides.getByText("design/slides")).toBeVisible();

        await seedClaudeAndCodex({ homeDir });
        await regainFocus(page);
        await setTargetEnabled(page, "Claude Code", true);
        await setTargetEnabled(page, "OpenAI Codex", true);
        await showScreen(page, "Library");
        const main = page.getByRole("main");
        const targets = main.getByRole("group", { name: "Install copies in" });
        const codex = targets.getByRole("checkbox", { name: "OpenAI Codex" });
        const claude = targets.getByRole("checkbox", { name: "Claude Code" });
        await codex.check();
        await expect(claude).not.toBeChecked();
        await expect(targets.getByText(/also visible to Cursor/)).toBeVisible();
        await scan(page, "Selected and unselected AI tools");
        await review.click();
        await expect(
          page.getByRole("heading", { name: "Ready to install" })
        ).toBeFocused();
        await scan(page, "Ready to install");
        await page.getByText("View selected Skills").press("Enter");
        await expect(page.getByText("notes, slides")).toBeVisible();
        await scan(page, "Ready to install with selected Skills expanded");
        await page.getByRole("button", { name: "Back" }).press("Enter");
        await codex.press("Space");
        await expect(codex).not.toBeChecked();
        await expect(codex).toBeFocused();
        await scan(page, "All AI tools cleared");
        const claudeSkills = join(homeDir, ".claude", "skills");
        const codexSkills = join(homeDir, ".agents", "skills");
        for (const folder of [claudeSkills, codexSkills])
          await seedUnmanagedNotes(folder);
        const slidesFolder = join(claudeSkills, "slides");
        await mkdir(slidesFolder);
        await writeFile(join(slidesFolder, "SKILL.md"), "local slides");
        await claude.check();
        await codex.check();
        const reviewFolders = page.getByRole("button", {
          name: "Review folders",
        });
        await expect(
          main.getByText("3 existing folders to review")
        ).toBeVisible();
        await scan(page, "Skills with existing folders");
        await reviewFolders.press("Enter");
        await expect(
          page.getByRole("heading", {
            name: "Choose which Skills to overwrite",
          })
        ).toBeFocused();
        await expect(
          main.getByText("All existing folders will be kept.")
        ).toBeVisible();
        await scan(page, "Existing folders kept by default");
        await page
          .getByRole("checkbox", { name: "notes, replace in Claude Code" })
          .press("Space");
        await expect(
          page.getByRole("checkbox", { name: "Replace all in Claude Code" })
        ).toBeChecked({ indeterminate: true });
        await expect(
          page.getByRole("button", { name: "Install and replace 1 folder" })
        ).toBeEnabled();
        await scan(page, "Mixed replacement choices");
        await page.emulateMedia({ forcedColors: "active" });
        const active = page.getByRole("button", {
          name: /Claude Code/,
          pressed: true,
        });
        await expect(active.locator("small")).toHaveCSS(
          "color",
          await active.evaluate((el) => getComputedStyle(el).color)
        );
        await page.emulateMedia({ forcedColors: "none" });
        await page
          .getByRole("button", { name: /OpenAI Codex/, pressed: false })
          .press("Enter");
        await expect(
          page.getByRole("button", { name: /Claude Code.*1 kept.*1 replaced/ })
        ).toBeVisible();
        await page
          .getByRole("checkbox", { name: "Replace all in OpenAI Codex" })
          .press("Space");
        await expect(
          main.getByText(
            "All existing files in 2 folders will be permanently overwritten."
          )
        ).toBeVisible();
        await scan(page, "Replacement warning across AI tools");
        await page
          .getByRole("button", { name: "Install and replace 2 folders" })
          .press("Enter");
        await expect(libraryRow(page, "notes")).toBeVisible();
        await expect(libraryRow(page, "slides")).toBeVisible();
        for (const folder of [claudeSkills, codexSkills]) {
          expect(await filesIn(join(folder, "notes"))).toMatchObject(
            namedSkillFiles("notes")
          );
        }
        expect(await filesIn(slidesFolder)).toEqual({
          "SKILL.md": "local slides",
        });
        expect(await filesIn(join(codexSkills, "slides"))).toMatchObject(
          slidesFiles
        );

        await page.getByRole("button", { name: "Add Skill" }).click();
        await submitRepository(input, "acme/pdf-tools");
        await review.click();
        const ready = page.getByRole("heading", { name: "Ready to install" });
        await expect(ready).toBeVisible();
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
        await expect(main.getByRole("alert")).toContainText(
          "Folder unavailable"
        );
        await expect(main.getByRole("button", { name: "Retry" })).toBeVisible();
        await expect(ready).toBeHidden();
        await scan(page, "Review after a failed folder check");
      }
    );
  });

  test(`axe (${theme}): queued Skills, background progress and failed installs`, async () => {
    await withCaptureSession(
      { theme, fakeGitHub: true },
      async ({ page, github }) => {
        const commit = github!.publish("acme/tools", {
          files: {
            "notes/SKILL.md": skillMarkdown(
              "name: notes\ndescription: Write notes."
            ),
            "pdf-tools/SKILL.md": pdfToolsSkill,
            "slides/SKILL.md": slidesFiles["SKILL.md"],
          },
        });
        const add = page.getByRole("button", { name: "Add to Library" });
        await add.click();
        await submitRepository(
          page.getByRole("textbox", { name: "GitHub repository" }),
          "acme/tools"
        );
        for (const name of ["notes", "pdf-tools", "slides"])
          await page.getByRole("checkbox", { name }).check();
        await page.getByRole("button", { name: "Review installation" }).click();
        const gateForPdf = gate();
        github!.pauseResponsesUntil(
          gateForPdf.waiting,
          commit.treeShaOf("pdf-tools")
        );
        try {
          await add.click();
          await expect(
            page.getByText("Downloaded", { exact: true })
          ).toBeVisible();
          await expect(page.getByText("Queued")).toBeVisible();
          await scan(page, "Downloaded, downloading and queued Skills");
          await page.getByRole("button", { name: "Add Skill" }).click();
          await expect(
            page.getByRole("progressbar", { name: "Installing 3 Skills" })
          ).toBeVisible();
          await scan(page, "Background progress while adding another Skill");
          await page.getByRole("button", { name: "Cancel" }).click();
          await expect(
            page.getByText("Downloading", { exact: true })
          ).toBeVisible();
          github!.simulateRateLimit();
        } finally {
          gateForPdf.release();
        }
        await expect(
          page.getByRole("button", { name: "Review pdf-tools" })
        ).toBeVisible();
        await scan(page, "Failed install with Review actions");
      }
    );
  });

  test(`axe (${theme}): installing a Skill`, async () => {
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
      const main = page.getByRole("main");
      const add = main.getByRole("button", { name: "Add to Library" });
      await add.click();
      await submitRepository(main.getByRole("textbox"), "acme/slides");
      await main.getByRole("button", { name: "Review installation" }).click();
      await expect(add).toBeEnabled();
      github.pauseResponsesUntil(pending.waiting);
      await add.press("Enter");
      await expect(main.getByText("Preparing installation…")).toBeVisible();
      const installing = main.getByRole("button", { name: "Installing…" });
      await expect(installing).toBeFocused();
      await expect(installing).toBeDisabled();
      await scan(page, "Preparing installation");
      await resume();
      const progress = main.getByRole("progressbar", {
        name: "Files downloaded for slides",
      });
      await expect(progress).toBeVisible();
      await expect(progress).toHaveAttribute("max", "1");
      await expect(main.getByText("Downloading")).toBeVisible();
      await scan(page, "Downloading a Skill");
      pending.release();
      await expect(main.getByText("Saving to Library…")).toBeVisible();
      await scan(page, "Saving to Library");
      await resume();
      await expect(main.getByText("Updating Library…")).toBeVisible();
      await scan(page, "Updating Library after installation");
      await resume();
      await expect(libraryRow(page, "slides")).toBeVisible();
    } finally {
      pending.release();
      await Promise.all([sandbox.close(), github.close()]);
    }
  });

  test(`axe (${theme}): saved Skill update behaviour and recovery from a failed save`, async () => {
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
          name: "Update check frequency",
        });
        const toggle = page.getByRole("switch", { name: "Auto-apply updates" });
        const daily = page.getByText("Check daily and let me apply updates");
        await expect(daily).toBeVisible();
        await expect(toggle).toHaveAccessibleDescription(
          /^If enabled,.*skips Modified copies/
        );
        await scan(page, "Daily Skill checks without auto-apply");

        // Block the first write after loading the default preferences.
        const blocked = join(userDataDir, "update-settings.json");
        await mkdir(blocked);
        await frequency.press("Home");
        const error = page.getByRole("alert");
        await expect(error).toContainText("Couldn't save update settings", {
          timeout: 10_000,
        });
        await expect(frequency).toBeFocused();
        await expect(frequency).toBeInViewport({ ratio: 1 });
        await expect(error).toBeInViewport();
        await expect(frequency).toHaveValue("daily");
        await expect(daily).toBeVisible();
        await scan(page, "Skill update preferences failed to save");

        await removePath(blocked);
        await page.keyboard.press("Home");
        await expect(frequency).toHaveValue("manual");
        await expect(error).toBeHidden();
        await page.keyboard.press("Tab");
        await expect(toggle).toBeFocused();
        await page.keyboard.press("Space");
        await expect(toggle).toBeChecked();
        await expect(toggle).toBeFocused();
        await expect(
          page.getByText("When I check, apply eligible updates automatically")
        ).toBeVisible();
        await scan(page, "Manual Skill checks with auto-apply");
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

  test(`axe (${theme}): Settings through GitHub sign-in`, async () => {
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
        await scan(page, "Signed out");
        await page.getByText("GitHub request limits").click();
        await expect(page.getByText(/60 to 5,000/)).toBeVisible();
        await scan(page, "GitHub request limits");

        await signIn.press("Enter");
        await expect
          .poll(() => githubRequests)
          .toContain("https://github.com/login/oauth/access_token");
        const code = page.getByText("WDJB-MJHT");
        await expect(code).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Copy code" })
        ).toBeFocused();
        await scan(page, "Pending device code");
        await expectCopyControlFits(page, "row");
        await expect(code).toBeVisible();

        approved = true;
        await expect(page.getByText("Signed in as @octocat")).toBeVisible();
        await scan(page, "Signed in");
        await page.getByText("Private repository access").click();
        await expect(
          page.getByText(/Both you and the Loadout GitHub App/)
        ).toBeVisible();
        await scan(page, "Private repository access");
      }
    );
  });

  test(`axe (${theme}): failed GitHub lookup and explicit retry through Settings`, async () => {
    let approved = false;
    await withCaptureSession(
      { theme, githubAccount: "signed-out", isDeviceApproved: () => approved },
      async ({ page, github, githubRequests }) => {
        github!.publish("acme/tools", { files: pdfToolsFiles, private: true });
        await page
          .getByRole("button", {
            name: /^(Add your first Skill|Add to Library)$/,
          })
          .press("Enter");
        const input = page.getByRole("textbox", { name: "GitHub repository" });
        await submitRepository(input, "acme/tools");
        const route = page.getByRole("button", {
          name: /sign in through Settings/i,
        });
        await expect(input).toHaveAccessibleDescription(
          /acme\/tools.*owner and repository name.*sign in through Settings/i
        );
        await expect(input).toBeFocused();
        await expectTheme(page, theme);
        await scan(page, "Failed public repository lookup");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await expect(route).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(
          page.getByRole("heading", { name: "GitHub" })
        ).toBeFocused();
        await expect(
          page.getByRole("button", { name: "Copy code" })
        ).toBeVisible();
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("button", { name: "Cancel" })
        ).toBeFocused();
        approved = true;
        await expect(
          page.getByRole("button", { name: "Return to Library" })
        ).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(input).toBeFocused();
        await expect(input).toHaveValue("acme/tools");
        await expect(page.getByRole("alert")).toHaveCount(0);
        await scan(page, "Source awaiting explicit retry after sign-in");
        const lookups = () =>
          githubRequests!.filter((url) => url.endsWith("/repos/acme/tools"));
        expect(lookups()).toHaveLength(1);
        await page.keyboard.press("Enter");
        await expect(
          page.getByRole("heading", { name: "Choose Skills and AI tools" })
        ).toBeFocused();
        expect(lookups()).toHaveLength(2);
        await page.getByRole("button", { name: "Cancel" }).click();
        await page
          .getByRole("button", {
            name: /^(Add your first Skill|Add to Library)$/,
          })
          .click();
        await submitRepository(input, "acme/missing");
        await expect(page.getByRole("alert")).toContainText(
          /acme\/missing.*Loadout GitHub App/
        );
        await expect(route).toHaveCount(0);
        await scan(page, "Signed-in repository access failure");
      }
    );
  });
}
