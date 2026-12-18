import { chmod, copyFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import pkg from "../package.json" with { type: "json" };
import { createCoreEngine, createGitHubConnection } from "../src/core";
import { startFakeGitHub } from "../src/core/testing/fake-github";
import { filesIn } from "../src/core/testing/folder-files";
import {
  pdfToolsFiles,
  pdfToolsLocalChange,
  slidesFiles,
} from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  libraryRow,
  openLibrary,
  openSettings,
  setAppearance,
  setTargetEnabled,
} from "./loadout-ui";

test("replacing, removing and reinstalling the AppImage preserves the Library and Target copies", async () => {
  const sandbox = await createElectronSandbox();
  const github = await startFakeGitHub();
  const executablePath = join(sandbox.homeDir, "Loadout.AppImage");
  const launch = () => sandbox.launch({ executablePath, env: sandbox.env });
  const install = async (image: string) => {
    await copyFile(image, executablePath);
    await chmod(executablePath, 0o755);
  };

  // Seed real profiles while the app is closed. Packaged Loadout never
  // receives test endpoints or needs credentials for the fixture Sources.
  async function seedSkill(dataDir: string, repository: string) {
    const engine = createCoreEngine({
      dataDir,
      host: { platform: "linux", homeDir: sandbox.homeDir, env: sandbox.env },
      ...createGitHubConnection(github),
      fileManager: { async openFolder() {} },
      async openExternal() {},
    });
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: false,
    });
    await engine.setTargetEnabled("claude-code", true);
    const { skills } = await engine.previewSource(repository);
    const source = skills[0]!.source;
    await engine.installSkills([{ source, targetIds: ["claude-code"] }]);
    return source;
  }

  try {
    const folder = await sandbox.installClaudeCode();
    const earlier = join(sandbox.root, "loadout");
    github.publish("acme/slides", { files: slidesFiles });
    await seedSkill(earlier, "acme/slides");
    const original = await filesIn(earlier);
    const unmanaged = await filesIn(folder);
    await install(process.env.LOADOUT_PREVIOUS_APPIMAGE!);
    const first = await launch();
    const page = await first.firstWindow();
    await expect(
      page.getByRole("button", { name: "Add your first Skill" })
    ).toBeVisible();
    await setTargetEnabled(page, "Claude Code", true);
    await openLibrary(page);
    await expect(
      page.getByRole("listitem", { name: "slides in Claude Code" })
    ).toBeVisible();
    await openSettings(page);
    await setAppearance(page, "dark");
    await first.close();
    expect(await filesIn(folder)).toEqual(unmanaged);
    expect(await filesIn(earlier)).toEqual(original);

    github.publish("acme/pdf-tools", { files: pdfToolsFiles });
    const profile = join(sandbox.root, "Loadout Desktop");
    const source = await seedSkill(profile, "acme/pdf-tools");
    const library = await filesIn(join(profile, "library"));
    await writeFile(
      join(folder, "pdf-tools", "reference", "forms.md"),
      pdfToolsLocalChange["reference/forms.md"]
    );
    const before = await filesIn(folder);
    async function checkProfile(version: string) {
      const app = await launch();
      expect(
        await app.evaluate(({ app: application }) => application.getVersion())
      ).toBe(version);
      const reopened = await app.firstWindow();
      await openLibrary(reopened);
      await expect(
        libraryRow(reopened, "pdf-tools").getByText("Modified")
      ).toBeVisible();
      await expect(
        reopened.getByRole("listitem", { name: "slides in Claude Code" })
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
  } finally {
    await Promise.all([github.close(), sandbox.close()]);
  }
});
