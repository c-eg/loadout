import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import {
  namedSkillFiles,
  pdfToolsFiles,
  pdfToolsSkill,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  checkForUpdates,
  expandSkillRow,
  installSkill,
  libraryRow,
  openLibrary,
  openSettings,
  openTargets,
  waitForFontsAndFrame,
} from "./loadout-ui";
import {
  environmentWithFakeGitHub,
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
      const modified = copies.getByRole("switch", { name: "Claude Code" });
      await expect(modified).toHaveAccessibleDescription("Modified");
      await expect(
        copies.getByRole("switch", { name: "Cursor" })
      ).toHaveAccessibleDescription("Missing");
      const unmanaged = page.getByRole("region", { name: "Unmanaged Skills" });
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
      await scanConfirmation(
        page.getByRole("button", { name: "Install Skill" }),
        "Claude Code already has an Unmanaged Skill named notes",
        { initialFocus: "Skip that Target" }
      );
      await expect(
        page.getByRole("checkbox", { name: "Claude Code" })
      ).toBeChecked();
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
        page.getByRole("switch", { name: "Enable Claude Code" })
      ).toBeChecked();
      const detected = page.getByRole("region", {
        name: "Detected on this computer",
      });
      await expect(
        detected.getByText("Paused", { exact: true }).filter({ visible: true })
      ).toHaveCount(2);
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
      await scanConfirmation(
        cleanup,
        "Remove all Managed Skills from Claude Code?",
        { returnFocus: actions }
      );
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
        const add = page.getByRole("button", { name: "Add to Library" });
        await expect(add).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Choose Targets" })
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

        await submitRepository(input, "acme/pdf-tools");
        await expect(
          page.getByRole("region", { name: "pdf-tools" })
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "Library only" })
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Choose Targets" })
        ).toBeVisible();
        await scan(page, "Single Skill preview with no enabled Targets");

        await submitRepository(input, "acme/collection");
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
          page.getByRole("heading", { name: "pdf-tools" })
        ).toBeFocused();
        expect(lookups()).toHaveLength(2);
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
