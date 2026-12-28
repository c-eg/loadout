import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { createCoreEngine, configureGitHub } from "../src/core";
import { installFakeGh } from "../src/core/testing/fake-gh-executable";
import type {
  FakeGitHub,
  FakeRepository,
} from "../src/core/testing/fake-github";
import { filesIn, removePath } from "../src/core/testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
} from "../src/core/testing/skill-fixtures";
import type { createElectronSandbox } from "./electron";
import { withFakeGhIn } from "./isolated-environment";
import { connectGitHubCli, openLibrary, openSettings } from "./loadout-ui";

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
    openGitHub: configureGitHub(github),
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

export async function seedClaudeAndCodex({ homeDir }: { homeDir: string }) {
  await mkdir(join(homeDir, ".claude"));
  await mkdir(join(homeDir, ".codex"));
}

export async function seedMixedDrift(homeDir: string) {
  await modifyPdfTools(join(homeDir, ".claude", "skills"));
  await removePath(join(homeDir, ".cursor", "skills", "pdf-tools"));
}

export async function seedUnmanagedNotes(skillsFolder: string) {
  const notes = join(skillsFolder, "notes");
  await mkdir(notes, { recursive: true });
  await writeFile(join(notes, "SKILL.md"), "my notes Skill");
}

export const gitHubConnectionFile = "github-connection.json";

// A GitHub CLI signed in as @octocat, found before any on this computer.
export async function withFakeGh(
  { root }: Awaited<ReturnType<typeof createElectronSandbox>>,
  env: Record<string, string>
) {
  const gh = await installFakeGh(join(root, "gh"));
  return { gh, env: withFakeGhIn(env, gh.folder) };
}

// For packaged launches, which nothing can be preloaded into.
export async function connectWithFixture(app: ElectronApplication) {
  await app.evaluate(() => {
    globalThis.fetch = async (url, init) => {
      const token = new Headers(init?.headers).get("authorization");
      if (
        url === "https://api.github.com/user" &&
        token === "Bearer gho_fixture"
      )
        return Response.json({ login: "octocat" });
      throw new Error("Unexpected request");
    };
  });
  await connectGitHubCli(await app.firstWindow());
}

export async function expectConnected(page: Page) {
  await expect(
    page.getByText("Connected to GitHub CLI as @octocat", { exact: true })
  ).toBeVisible();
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
    window.getByRole("heading", {
      name: "Which AI tools should Loadout manage?",
    })
  ).toBeVisible();
  await openSettings(window);
  await expect(window.getByRole("radio", { name: "System" })).toBeChecked();
  await expect(
    window.getByRole("radio", { name: "Let me choose" })
  ).toBeChecked();
  await expect(
    lstat(join(directory, gitHubConnectionFile))
  ).rejects.toMatchObject({ code: "ENOENT" });
  await expect(
    window.getByRole("switch", { name: "Manage Skills for Claude Code" })
  ).not.toBeChecked();
  return window;
}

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
  await openLibrary(page);
  await expect(
    page
      .getByRole("region", { name: "Added outside Loadout" })
      .getByRole("listitem", { name: /^pdf-tools/ })
  ).toContainText("Claude Code");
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
  const { engine: earlier } = await seedClaudeSkill({
    dataDir: oldProfile,
    homeDir,
    env: { CLAUDE_CONFIG_DIR: realConfig },
    github,
    repository: "acme/pdf-tools",
    files: pdfToolsFiles,
  });
  await earlier.setAppearance("dark");
  await earlier.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
  await modifyPdfTools(realSkills);
  await writeFile(
    join(oldProfile, gitHubConnectionFile),
    '{"login":"earlier"}'
  );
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
