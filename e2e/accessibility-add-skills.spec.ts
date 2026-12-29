import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import { startFakeGitHub } from "../src/core/testing/fake-github";
import { gate } from "../src/core/testing/gate";
import {
  collectionFiles,
  namedSkillFiles,
  pdfToolsSkill,
  skillMarkdown,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { loadoutBridgeChannels } from "../src/shared/loadout-bridge";
import { createElectronSandbox } from "./electron";
import {
  findSkills,
  libraryRow,
  openLibrary,
  openSettings,
  openUpdates,
  regainFocus,
  setTargetEnabled,
  showScreen,
} from "./loadout-ui";
import {
  environmentWithFakeGitHub,
  seedClaudeAndCodex,
  seedUnmanagedNotes,
} from "./profiles";
import { expectTheme, scan } from "./axe";

for (const theme of ["light", "dark"] as const) {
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
            ...Object.fromEntries(
              Array.from({ length: 40 }, (_, index) => [
                `notes/pages/${index}.md`,
                "# example",
              ])
            ),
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
        ]) {
          await mkdir(join(homeDir, ...folder), { recursive: true });
        }

        await regainFocus(page);
        await expect(
          page.getByRole("checkbox", { name: "All 6 tools" })
        ).toBeVisible();
        await scan(page, "First launch with many AI tools");
        await page.getByRole("button", { name: "Skip", exact: true }).click();
        await expect(
          page.getByRole("textbox", { name: "Where are your first Skills?" })
        ).toBeFocused();
        await scan(page, "First launch: where the first Skills are");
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
        await page.getByRole("button", { name: "43 files in notes" }).click();
        await scan(
          page,
          "Competing folders, open files and an unusable folder"
        );
        await folders.getByRole("radio", { name: "stable/pdf-tools" }).check();

        const own = [
          join(homeDir, ".claude", "skills"),
          join(homeDir, ".agents", "skills"),
        ];

        for (const folder of own) {
          await seedUnmanagedNotes(folder);
        }

        const slides = join(own[0]!, "slides");
        await mkdir(slides);
        await writeFile(join(slides, "SKILL.md"), "local slides");
        await setTargetEnabled(page, "Claude Code", true);
        await setTargetEnabled(page, "OpenAI Codex", true);
        await showScreen(page, "Library");
        await page.getByRole("checkbox", { name: "Claude Code" }).check();
        await page.getByRole("checkbox", { name: "OpenAI Codex" }).check();
        await expect(page.getByText("3 folders already exist.")).toBeVisible();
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

        for (const name of names) {
          await page.getByRole("checkbox", { name }).check();
        }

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
            page.getByRole("progressbar", { name: "Adding Skills" })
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

      function resume() {
        return app.evaluate((electron) => electron.app.emit("resume-install"));
      }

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
}
