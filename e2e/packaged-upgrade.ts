import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { startFakeGitHub } from "../src/core/testing/fake-github";
import { filesIn } from "../src/core/testing/folder-files";
import { slidesFiles } from "../src/core/testing/skill-fixtures";
import type { ElectronSandbox } from "./electron";
import {
  openLibrary,
  openSettings,
  openTargets,
  setAppearance,
  setTargetEnabled,
} from "./loadout-ui";
import {
  expectFreshProfile,
  fixtureEngine,
  installFixtureSkill,
  seedEarlierProfile,
} from "./profiles";

async function expectUnmanagedCopy(page: Page) {
  await openLibrary(page);
  await expect(
    page
      .getByRole("region", { name: "Unmanaged Skills" })
      .getByRole("listitem", { name: "pdf-tools in Claude Code" })
  ).toBeVisible();
}

export async function prepareUpgrade(
  sandbox: ElectronSandbox,
  launch: (env: Record<string, string>) => Promise<ElectronApplication>
) {
  const github = await startFakeGitHub();
  try {
    const { env, oldProfile, oldProfileFiles, realSkills, initialTargetFiles } =
      await seedEarlierProfile(sandbox, github);
    const desktop = join(sandbox.root, "Loadout Desktop");
    const first = await launch(env);
    const page = await expectFreshProfile(first, desktop);
    await expect(page.getByText(realSkills, { exact: true })).toBeVisible();
    await setTargetEnabled(page, "Claude Code", true);
    await expectUnmanagedCopy(page);
    await openSettings(page);
    await setAppearance(page, "light");
    await first.close();
    expect(await filesIn(realSkills)).toEqual(initialTargetFiles);
    expect(await filesIn(oldProfile)).toEqual(oldProfileFiles);

    // Only the offline fixture talks to fake GitHub. The installed app
    // ignores endpoint overrides and uses the profile written by the engine.
    const engine = fixtureEngine(desktop, sandbox.homeDir, github, env);
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: false,
    });
    const source = await installFixtureSkill(
      engine,
      github,
      "acme/slides",
      slidesFiles
    );
    await writeFile(
      join(realSkills, "slides", "SKILL.md"),
      slidesFiles["SKILL.md"] + "Local edit\n"
    );
    const targetFiles = await filesIn(realSkills);

    return async function expectPreserved() {
      const app = await launch(env);
      const reopened = await app.firstWindow();
      await expectUnmanagedCopy(reopened);
      expect(
        await reopened.evaluate(() => window.loadout.listLibrarySkills())
      ).toMatchObject([
        {
          name: "slides",
          source,
          activeTargets: [{ id: "claude-code", copy: "modified" }],
        },
      ]);
      await openTargets(reopened);
      await expect(
        reopened.getByRole("switch", { name: "Enable Claude Code" })
      ).toBeChecked();
      await openSettings(reopened);
      await expect(
        reopened.getByRole("radio", { name: "Light" })
      ).toBeChecked();
      expect(
        await reopened.evaluate(() => window.loadout.getUpdateSettings())
      ).toEqual({
        frequency: "manual",
        autoApplyUpdates: false,
      });
      await app.close();
      expect(await filesIn(join(desktop, "library", "slides"))).toEqual(
        slidesFiles
      );
      expect(await filesIn(realSkills)).toEqual(targetFiles);
      expect(await filesIn(oldProfile)).toEqual(oldProfileFiles);
    };
  } finally {
    await github.close();
  }
}
