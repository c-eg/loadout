import { chmod, copyFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import pkg from "../package.json" with { type: "json" };
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import { filesIn } from "../src/core/testing/folder-files";
import { pdfToolsFiles, slidesFiles } from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  libraryRow,
  openLibrary,
  openSettings,
  setAppearance,
  setTargetEnabled,
} from "./loadout-ui";
import {
  expectFreshProfile,
  seedClaudeSkill,
  modifyPdfTools,
} from "./profiles";

let sandbox: Awaited<ReturnType<typeof createElectronSandbox>>;
let github: FakeGitHub;
let folder: string;
let earlier: string;

test.beforeEach(async () => {
  sandbox = await createElectronSandbox();
  github = await startFakeGitHub();
  folder = await sandbox.installClaudeCode();
  earlier = join(sandbox.root, "loadout");
  const { engine } = await seedClaudeSkill({
    homeDir: sandbox.homeDir,
    env: sandbox.env,
    github,
    dataDir: earlier,
    repository: "acme/slides",
    files: slidesFiles,
  });
  await engine.setAppearance("dark");
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: true,
  });
});

test.afterEach(async () => {
  await Promise.all([github.close(), sandbox.close()]);
});

test("the downloaded AppImage starts fresh and leaves earlier copies Unmanaged", async () => {
  const original = await filesIn(earlier);
  const unmanaged = await filesIn(folder);
  const app = await sandbox.launch({
    executablePath: process.env.LOADOUT_EXECUTABLE!,
    env: sandbox.env,
  });
  const page = await expectFreshProfile(
    app,
    join(sandbox.root, "Loadout Desktop")
  );
  await setTargetEnabled(page, "Claude Code", true);
  await openLibrary(page);
  await expect(
    page.getByRole("listitem", { name: "slides, added outside Loadout" })
  ).toBeVisible();
  await app.close();
  expect(await filesIn(folder)).toEqual(unmanaged);
  expect(await filesIn(earlier)).toEqual(original);
});

test("replacing, removing and reinstalling the AppImage preserves the Library and Target copies", async () => {
  const executablePath = join(sandbox.homeDir, "Loadout.AppImage");

  function launch() {
    return sandbox.launch({ executablePath, env: sandbox.env });
  }

  async function install(image: string) {
    await copyFile(image, executablePath);
    await chmod(executablePath, 0o755);
  }

  const original = await filesIn(earlier);
  const profile = join(sandbox.root, "Loadout Desktop");
  const { engine, source } = await seedClaudeSkill({
    homeDir: sandbox.homeDir,
    env: sandbox.env,
    github,
    dataDir: profile,
    repository: "acme/pdf-tools",
    files: pdfToolsFiles,
  });
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: false,
  });
  const library = await filesIn(join(profile, "library"));
  await install(process.env.LOADOUT_PREVIOUS_APPIMAGE!);
  const first = await launch();
  const page = await first.firstWindow();
  await openSettings(page);
  await setAppearance(page, "dark");
  await first.close();
  await modifyPdfTools(folder);
  const before = await filesIn(folder);

  async function checkProfile(version: string) {
    const app = await launch();
    expect(
      await app.evaluate(({ app: application }) => application.getVersion())
    ).toBe(version);
    const reopened = await app.firstWindow();
    await openLibrary(reopened);
    await expect(
      libraryRow(reopened, "pdf-tools").getByText("Modified in Claude Code")
    ).toBeVisible();
    await expect(
      reopened.getByRole("listitem", { name: "slides, added outside Loadout" })
    ).toBeVisible();
    expect(
      await reopened.evaluate(() => window.loadout.listLibrarySkills())
    ).toMatchObject([
      {
        name: "pdf-tools",
        source,
        activeTargets: [{ id: "claude-code", copy: "modified" }],
      },
    ]);
    await openSettings(reopened);
    await expect(reopened.getByRole("radio", { name: "Dark" })).toBeChecked();
    await app.close();
    expect(await filesIn(earlier)).toEqual(original);
    expect(await filesIn(folder)).toEqual(before);
    expect(await filesIn(join(profile, "library"))).toEqual(library);
  }

  await checkProfile("0.0.0-test");
  await install(process.env.LOADOUT_EXECUTABLE!);
  await checkProfile(pkg.version);
  await unlink(executablePath);
  expect(await filesIn(folder)).toEqual(before);
  await install(process.env.LOADOUT_EXECUTABLE!);
  await checkProfile(pkg.version);
});
