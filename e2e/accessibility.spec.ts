import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import { removePath } from "../src/core/testing/folder-files";
import {
  namedSkillFiles,
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  expandSkillRow,
  libraryRow,
  openSettings,
  openTargets,
  waitForFontsAndFrame,
} from "./loadout-ui";
import {
  environmentWithFakeGitHub,
  modifyPdfTools,
  seedClaudeSkill,
} from "./profiles";

async function seedLibrary(
  sandbox: Awaited<ReturnType<typeof createElectronSandbox>>,
  github: FakeGitHub
) {
  const { homeDir } = sandbox;
  const claude = await sandbox.installClaudeCode();
  const cursor = join(homeDir, ".cursor");
  await mkdir(cursor);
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

  await modifyPdfTools(claude);
  await removePath(join(cursor, "skills", "pdf-tools"));
  await mkdir(join(claude, "notes"));
  await writeFile(
    join(claude, "notes", "SKILL.md"),
    namedSkillFiles("notes")["SKILL.md"]
  );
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

for (const theme of ["light", "dark"] as const) {
  test(`axe (${theme}): Library, notifications and Targets`, async () => {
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
      await scan(page, "Populated Library");

      await page.getByRole("button", { name: /Needs attention/ }).click();
      await expect(slides).toBeHidden();
      await expect(pdf).toBeVisible();
      await scan(page, "Filtered Library");
      await page.getByRole("searchbox").fill("slides");
      await expect(
        page.getByText("No Skills match your filters.")
      ).toBeVisible();
      await scan(page, "No matching Skills");

      await page.getByRole("button", { name: "Clear filters" }).click();
      await expandSkillRow(pdf);
      const copies = pdf.getByRole("group", { name: "Active in" });
      await expect(
        copies.getByRole("switch", { name: "Claude Code" })
      ).toHaveAccessibleDescription("Modified");
      await expect(
        copies.getByRole("switch", { name: "Cursor" })
      ).toHaveAccessibleDescription("Missing");
      await expect(
        page.getByRole("region", { name: "Unmanaged Skills" })
      ).toContainText("notes");
      await scan(
        page,
        "Expanded Managed Skill with Drift and Unmanaged Skills"
      );

      github.simulateRateLimit(3600);
      await page
        .getByRole("button", { name: "Check for Updates" })
        .press("Enter");
      const dismiss = page
        .getByRole("region", { name: "Notifications" })
        .getByRole("button", { name: /^Dismiss notification/ });
      await expect(dismiss).toBeVisible();
      await scan(page, "Skill Update Check warning toast");
      await dismiss.click();

      await openTargets(page);
      await expect(
        page.getByRole("switch", { name: "Enable Claude Code" })
      ).toBeChecked();
      const detected = page.getByRole("region", {
        name: "Detected on this computer",
      });
      await expect(detected.getByText("Paused", { exact: true })).toHaveCount(
        2
      );
      await scan(page, "Detected and Paused Targets");
      const actions = page.getByRole("button", {
        name: "More actions for Claude Code",
      });
      await actions.press("Enter");
      const cleanup = page.getByRole("menuitem", {
        name: "Remove all Managed Skills",
      });
      await expect(cleanup).toBeFocused();
      await scan(page, "Target actions menu");
      await cleanup.press("Enter");
      const dialog = page.getByRole("alertdialog", {
        name: /Remove all Managed Skills from Claude Code/,
      });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAccessibleDescription(/.+/);
      await expect.soft(page.locator("dialog:modal")).toBeVisible();
      await scan(page, "Cleanup confirmation");
      await page.keyboard.press("Escape");
      await expect(actions).toBeFocused();
    } finally {
      await Promise.all([sandbox.close(), github.close()]);
    }
  });

  test(`axe (${theme}): empty Library and Add Skill`, async () => {
    await withCaptureSession(
      { theme, fakeGitHub: true },
      async ({ page, github }) => {
        github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
        github!.publish("acme/collection", {
          files: {
            "stable/pdf-tools/SKILL.md": pdfToolsSkill,
            "beta/pdf-tools/SKILL.md": pdfToolsSkill,
            "slides/SKILL.md": slidesFiles["SKILL.md"],
            "broken/SKILL.md": skillMarkdown("name: broken"),
          },
        });
        const add = page.getByRole("button", { name: "Add your first Skill" });
        await expect(add).toBeVisible();
        await expectTheme(page, theme);
        await scan(page, "Empty Library");

        await add.click();
        const input = page.getByRole("textbox", { name: "GitHub repository" });
        await expect(input).toBeFocused();
        await scan(page, "Add Skill input");
        await input.fill("acme/missing");
        await input.press("Enter");
        await expect(page.getByRole("alert")).toContainText("acme/missing");
        await scan(page, "Source error");

        await input.fill("acme/pdf-tools");
        await input.press("Enter");
        await expect(
          page.getByRole("region", { name: "pdf-tools" })
        ).toBeVisible();
        await scan(page, "Single Skill preview");

        await input.fill("acme/collection");
        await input.press("Enter");
        await expect(page.getByText(/choose at most one/)).toBeVisible();
        await expect(
          page.getByRole("region", { name: "Folders Loadout can't install" })
        ).toContainText("broken");
        await page.getByRole("checkbox", { name: /stable\/pdf-tools/ }).check();
        await scan(page, "Skill picker with variants and rejected folders");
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
        await scan(page, "Signed out");

        await signIn.press("Enter");
        await expect
          .poll(() => githubRequests)
          .toContain("https://github.com/login/oauth/access_token");
        const code = page.getByText("WDJB-MJHT");
        await expect(code).toBeVisible();
        await scan(page, "Pending device code");
        await expect(code).toBeVisible();

        approved = true;
        await expect(page.getByText("Signed in as @octocat")).toBeVisible();
        await scan(page, "Signed in");
      }
    );
  });
}
