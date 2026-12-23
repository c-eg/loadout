import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
} from "@playwright/test";
import { withCaptureSession } from "../scripts/capture-screenshots.mjs";
import { filesIn, removePath } from "../src/core/testing/folder-files";
import {
  pdfToolsFiles,
  skillMarkdown,
} from "../src/core/testing/skill-fixtures";
import { isolatedElectronEnvironment } from "./isolated-environment";
import {
  installSkill,
  openSettings,
  openTool,
  setTargetEnabled,
  signInWithGitHub,
} from "./loadout-ui";

// Screenshot sessions launch the current build and, through withBuiltRef,
// older ones. Each must use the session's temporary profile and leave the
// sample Skills Folders outside it, or Loadout pauses the sample Targets.

const legacyMain = join(import.meta.dirname, "legacy-capture-main.cjs");

const notesFiles = {
  "SKILL.md": skillMarkdown("name: notes\ndescription: Kept by hand."),
};

interface LegacyStatus {
  dataDir: string;
  target: { skillsFolder: string; paused: boolean };
}

interface LegacyLoadout {
  status(): LegacyStatus;
  install(name: string, files: Record<string, string>): void;
}

// Set by the fixture in the main process, where app.evaluate runs.
type LegacyGlobal = typeof globalThis & { legacyLoadout: LegacyLoadout };

function skillsFolderIn(homeDir: string) {
  return join(homeDir, ".claude", "skills");
}

// An Unmanaged Skill that every launch must leave unchanged.
async function seedSampleHome({ homeDir }: { homeDir: string }) {
  const notes = join(skillsFolderIn(homeDir), "notes");
  await mkdir(notes, { recursive: true });
  await writeFile(join(notes, "SKILL.md"), notesFiles["SKILL.md"]);
}

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return !path.startsWith("..") && !isAbsolute(path);
}

function expectApart(profile: string, skillsFolder: string) {
  expect(contains(profile, skillsFolder)).toBe(false);
  expect(contains(skillsFolder, profile)).toBe(false);
}

function profilePaths(instance: ElectronApplication) {
  return instance.evaluate(({ app }) => ({
    appData: app.getPath("appData"),
    userData: app.getPath("userData"),
    sessionData: app.getPath("sessionData"),
  }));
}

test("screenshot sessions give the current build its temporary profile and a writable sample Target", async () => {
  await withCaptureSession(
    { fakeGitHub: true, setupSandbox: seedSampleHome },
    async ({ app, page, sandboxDir, homeDir, userDataDir, github }) => {
      const skillsFolder = skillsFolderIn(homeDir);
      expect(await profilePaths(app)).toEqual({
        appData: sandboxDir,
        userData: userDataDir,
        sessionData: userDataDir,
      });
      expectApart(userDataDir, skillsFolder);

      await setTargetEnabled(page, "Claude Code", true);
      await expect(page.getByText("Paused", { exact: true })).toHaveCount(0);
      await openTool(page, "Claude Code");
      await page.getByRole("button", { name: "More for Claude Code" }).click();
      await expect(page.getByText(skillsFolder, { exact: true })).toBeVisible();

      github!.publish("acme/pdf-tools", { files: pdfToolsFiles });
      await installSkill(page, "acme/pdf-tools", "pdf-tools");

      expect(await filesIn(skillsFolder)).toEqual({
        ...prefixed("notes", notesFiles),
        ...prefixed("pdf-tools", pdfToolsFiles),
      });
      expect((await readdir(sandboxDir)).toSorted()).toEqual([
        "Loadout Development",
        "home",
      ]);
    }
  );
});

test("the GitHub fixture can sign in and say so in a notification", async () => {
  await withCaptureSession(
    { githubAccount: "signed-out" },
    async ({ page }) => {
      await signInWithGitHub(page);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        page
          .getByRole("region", { name: "Notifications" })
          .getByText("Signed in to GitHub as @octocat.")
      ).toBeVisible();
    }
  );
});

test("screenshot sessions give builds from before profile isolation the same temporary profile", async () => {
  await withCaptureSession(
    { mainEntry: legacyMain, setupSandbox: seedSampleHome },
    async ({ app, sandboxDir, homeDir, userDataDir }) => {
      const skillsFolder = skillsFolderIn(homeDir);
      expect(await profilePaths(app)).toMatchObject({
        appData: sandboxDir,
        userData: userDataDir,
      });
      expect(
        await app.evaluate(() =>
          (globalThis as LegacyGlobal).legacyLoadout.status()
        )
      ).toEqual({
        dataDir: userDataDir,
        target: { skillsFolder, paused: false },
      });
      expectApart(userDataDir, skillsFolder);

      await app.evaluate(
        (_electron, files) =>
          (globalThis as LegacyGlobal).legacyLoadout.install(
            "pdf-tools",
            files
          ),
        pdfToolsFiles
      );

      expect(await filesIn(skillsFolder)).toEqual({
        ...prefixed("notes", notesFiles),
        ...prefixed("pdf-tools", pdfToolsFiles),
      });
      expect(await filesIn(join(userDataDir, "library", "pdf-tools"))).toEqual(
        pdfToolsFiles
      );
      expect((await readdir(sandboxDir)).toSorted()).toEqual([
        "Loadout Development",
        "home",
      ]);
    }
  );
});

// Guards the fixture: the layout before cb0f688 passed the whole temporary
// root as userData, which put the sample home inside the older build's profile.
test("the legacy fixture pauses its Target under the earlier screenshot layout", async () => {
  const sandboxDir = await mkdtemp(join(tmpdir(), "loadout-e2e-"));
  const homeDir = join(sandboxDir, "home");
  await seedSampleHome({ homeDir });
  const app = await electron.launch({
    args: [legacyMain, `--user-data-dir=${sandboxDir}`],
    env: isolatedElectronEnvironment(homeDir),
  });
  try {
    expect(
      await app.evaluate(() =>
        (globalThis as LegacyGlobal).legacyLoadout.status()
      )
    ).toEqual({
      dataDir: sandboxDir,
      target: { skillsFolder: skillsFolderIn(homeDir), paused: true },
    });
  } finally {
    await app.close();
    await removePath(sandboxDir);
  }
});

test("a session cleans up everything it made under a chosen temp root", async () => {
  const outer = await mkdtemp(join(tmpdir(), "loadout-e2e-"));
  try {
    await withCaptureSession(
      { tempRoot: join(outer, "lt"), setupSandbox: seedSampleHome },
      async ({ page, homeDir }) => {
        expect(contains(outer, homeDir)).toBe(true);
        await openSettings(page);
        await expect(
          page.getByRole("listitem", { name: "Claude Code", exact: true })
        ).toBeVisible();
      }
    );
    expect(await readdir(outer)).toEqual([]);
  } finally {
    await removePath(outer);
  }
});

function prefixed(folder: string, files: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(files).map(([file, content]) => [
      `${folder}/${file}`,
      content,
    ])
  );
}
