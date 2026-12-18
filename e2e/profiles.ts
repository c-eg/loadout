import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type ElectronApplication } from "@playwright/test";
import {
  createCoreEngine,
  createGitHubConnection,
  type CoreEngine,
} from "../src/core";
import type { FakeGitHub } from "../src/core/testing/fake-github";
import { filesIn } from "../src/core/testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
} from "../src/core/testing/skill-fixtures";
import type { ElectronSandbox } from "./electron";
import { openSettings, openTargets } from "./loadout-ui";

export function fixtureEngine(
  dataDir: string,
  homeDir: string,
  github: FakeGitHub,
  env: Record<string, string>
) {
  return createCoreEngine({
    dataDir,
    host: { platform: process.platform, homeDir, env },
    ...createGitHubConnection(github),
    fileManager: { async openFolder() {} },
    async openExternal() {},
  });
}

export async function installFixtureSkill(
  engine: CoreEngine,
  github: FakeGitHub,
  repository: string,
  files: Record<string, string>
) {
  github.publish(repository, { files });
  const { skills } = await engine.previewSource(repository);
  expect(skills).toHaveLength(1);
  const source = skills[0]!.source;
  await engine.installSkills([{ source, targetIds: ["claude-code"] }]);
  return source;
}

export async function seedEarlierProfile(
  sandbox: ElectronSandbox,
  github: FakeGitHub,
  environment = sandbox.env
) {
  const { homeDir } = sandbox;
  const oldProfile = join(sandbox.root, "loadout");
  const realConfig = join(homeDir, "custom-claude");
  const realSkills = join(realConfig, "skills");
  const modified = join(realSkills, "pdf-tools");
  await mkdir(realConfig);
  const env: Record<string, string> = {
    ...environment,
    CLAUDE_CONFIG_DIR: realConfig,
  };
  delete env.LOADOUT_REAL_TARGETS;
  const earlier = fixtureEngine(oldProfile, homeDir, github, env);
  await earlier.setTargetEnabled("claude-code", true);
  await earlier.setAppearance("dark");
  await earlier.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await installFixtureSkill(earlier, github, "acme/pdf-tools", pdfToolsFiles);
  await writeFile(
    join(modified, "reference", "forms.md"),
    pdfToolsLocalChange["reference/forms.md"]
  );
  await writeFile(join(oldProfile, "github.enc"), "older encrypted credential");
  return {
    env,
    oldProfile,
    oldProfileFiles: await filesIn(oldProfile),
    realSkills,
    initialTargetFiles: await filesIn(realSkills),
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
