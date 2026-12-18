import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { createCoreEngine, createGitHubConnection } from "../src/core";
import type { FakeGitHub } from "../src/core/testing/fake-github";
import { filesIn } from "../src/core/testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
} from "../src/core/testing/skill-fixtures";
import type { createElectronSandbox } from "./electron";
import { openSettings, openTargets } from "./loadout-ui";

export function environmentWithFakeGitHub(
  sandbox: Awaited<ReturnType<typeof createElectronSandbox>>,
  github: FakeGitHub
): Record<string, string> {
  return {
    ...sandbox.env,
    LOADOUT_GITHUB_API_URL: github.apiBaseUrl,
    LOADOUT_GITHUB_RAW_URL: github.rawBaseUrl,
  };
}

export async function expectEarlierCopyUnmanaged(page: Page) {
  await expect(
    page
      .getByRole("region", { name: "Unmanaged Skills" })
      .getByRole("listitem", { name: "pdf-tools in Claude Code" })
  ).toBeVisible();
}

export function profileEngine(
  dataDir: string,
  homeDir: string,
  env: Record<string, string>,
  github: FakeGitHub
) {
  return createCoreEngine({
    dataDir,
    host: { platform: process.platform, homeDir, env },
    ...createGitHubConnection(github),
    fileManager: { async openFolder() {} },
    async openExternal() {},
  });
}

export async function seedEarlierProfile(
  sandbox: Awaited<ReturnType<typeof createElectronSandbox>>,
  github: FakeGitHub
) {
  const { homeDir } = sandbox;
  const oldProfile = join(sandbox.root, "loadout");
  const realConfig = join(homeDir, "custom-claude");
  const realSkills = join(realConfig, "skills");
  const modified = join(realSkills, "pdf-tools");
  await mkdir(realConfig);
  github.publish("acme/pdf-tools", { files: pdfToolsFiles });
  const earlier = profileEngine(
    oldProfile,
    homeDir,
    { CLAUDE_CONFIG_DIR: realConfig },
    github
  );
  await earlier.setTargetEnabled("claude-code", true);
  await earlier.setAppearance("dark");
  await earlier.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  const { skills } = await earlier.previewSource("acme/pdf-tools");
  await earlier.installSkills([
    { source: skills[0]!.source, targetIds: ["claude-code"] },
  ]);
  await writeFile(
    join(modified, "reference", "forms.md"),
    pdfToolsLocalChange["reference/forms.md"]
  );
  await writeFile(join(oldProfile, "github.enc"), "older encrypted credential");
  const env: Record<string, string> = {
    ...environmentWithFakeGitHub(sandbox, github),
    CLAUDE_CONFIG_DIR: realConfig,
  };
  delete env.LOADOUT_REAL_TARGETS;
  return {
    env,
    oldProfile,
    original: await filesIn(oldProfile),
    realSkills,
    before: await filesIn(realSkills),
    modified,
  };
}

export async function expectFreshProfile(
  instance: ElectronApplication,
  directory: string
) {
  const window = await instance.firstWindow();
  expect(
    await instance.evaluate(({ app }) => [
      app.getPath("userData"),
      app.getPath("sessionData"),
    ])
  ).toEqual([directory, directory]);
  await expect(
    window.getByRole("button", { name: "Add your first Skill" })
  ).toBeVisible();
  await openSettings(window);
  await expect(window.getByRole("radio", { name: "System" })).toBeChecked();
  await expect(
    window.getByRole("switch", { name: "Auto-apply updates" })
  ).not.toBeChecked();
  await expect(lstat(join(directory, "github.enc"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  await openTargets(window);
  await expect(
    window.getByRole("switch", { name: "Enable Claude Code" })
  ).not.toBeChecked();
  return window;
}
