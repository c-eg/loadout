import { lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type ElectronApplication } from "@playwright/test";
import { createCoreEngine, createGitHubConnection } from "../src/core";
import type {
  FakeGitHub,
  FakeRepository,
} from "../src/core/testing/fake-github";
import { pdfToolsLocalChange } from "../src/core/testing/skill-fixtures";
import { openSettings, openTargets } from "./loadout-ui";

// Seed a real profile with the app closed. Only the fixture engine sees
// fake GitHub endpoints, so packaged launches keep production behaviour.
export async function seedClaudeSkill({
  dataDir,
  homeDir,
  env,
  github,
  repository,
  files,
}: {
  dataDir: string;
  homeDir: string;
  env: Record<string, string>;
  github: FakeGitHub;
  repository: string;
  files: FakeRepository["files"];
}) {
  github.publish(repository, { files });
  const engine = createCoreEngine({
    dataDir,
    host: { platform: process.platform, homeDir, env },
    ...createGitHubConnection(github),
    fileManager: { async openFolder() {} },
    async openExternal() {},
  });
  await engine.setTargetEnabled("claude-code", true);
  const { skills } = await engine.previewSource(repository);
  const source = skills[0]!.source;
  await engine.installSkills([{ source, targetIds: ["claude-code"] }]);
  return { engine, source };
}

export function modifyPdfTools(skillsFolder: string) {
  return writeFile(
    join(skillsFolder, "pdf-tools", "reference", "forms.md"),
    pdfToolsLocalChange["reference/forms.md"]
  );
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
