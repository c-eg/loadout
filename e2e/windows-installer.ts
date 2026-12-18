import { existsSync } from "node:fs";
import { access, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import pkg from "../package.json" with { type: "json" };
import { runHidden } from "../scripts/hidden-process";
import { startFakeGitHub } from "../src/core/testing/fake-github";
import { filesIn } from "../src/core/testing/folder-files";
import { slidesFiles } from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  openLibrary,
  openSettings,
  setAppearance,
  setTargetEnabled,
} from "./loadout-ui";
import { checkPackagedApp } from "./packaged-smoke";
import {
  expectFreshProfile,
  profileEngine,
  seedEarlierProfile,
} from "./profile-fixtures";

async function windows(
  action: "Clean" | "Remove" | "Installed",
  version?: string
) {
  const { stdout } = await runHidden(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      join(import.meta.dirname, "windows-installation.ps1"),
      action,
      ...(version ? [version] : []),
    ],
    60_000
  );
  return stdout.trim();
}

async function installed(
  version: string
): Promise<{ executable: string; shortcut: string }> {
  return JSON.parse(await windows("Installed", version));
}

test("Windows upgrades and reinstalls Loadout without disturbing profiles or Target copies", async () => {
  const baseline = resolve("dist/baseline/Loadout-0.0.0-Windows-x64.exe");
  const installer = resolve(`dist/Loadout-${pkg.version}-Windows-x64.exe`);
  await Promise.all([access(baseline), access(installer)]);
  await windows("Clean");
  const sandbox = await createElectronSandbox();
  const github = await startFakeGitHub();
  try {
    const { env, oldProfile, original, realSkills, before } =
      await seedEarlierProfile(sandbox, github);
    const profile = join(sandbox.root, "Loadout Desktop");
    const launch = (executablePath: string) =>
      sandbox.launch({ executablePath, env });
    await runHidden(baseline, [], 60_000);
    const { executable, shortcut } = await installed("0.0.0");
    await runHidden(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        join(import.meta.dirname, "start-loadout.ps1"),
        shortcut,
        join(sandbox.root, "start"),
      ],
      45_000,
      sandbox.env
    );
    await access(join(sandbox.root, "start", "Loadout Desktop"));
    const first = await launch(executable);
    expect(await first.evaluate(({ app }) => app.getVersion())).toBe("0.0.0");
    const page = await expectFreshProfile(first, profile);
    await setTargetEnabled(page, "Claude Code", true);
    await openLibrary(page);
    await expect(
      page.getByRole("listitem", { name: "pdf-tools in Claude Code" })
    ).toBeVisible();
    await openSettings(page);
    await setAppearance(page, "light");
    await first.close();
    expect(await filesIn(realSkills)).toEqual(before);

    // Packaged Loadout ignores test endpoints. Seed via the Core Engine while
    // the app is closed, then verify through the installed preload and UI.
    const engine = profileEngine(profile, sandbox.homeDir, env, github);
    await engine.setUpdateSettings({
      frequency: "manual",
      autoApplyUpdates: false,
    });
    github.publish("acme/slides", { files: slidesFiles });
    const { skills } = await engine.previewSource("acme/slides");
    const source = skills[0]!.source;
    await engine.installSkills([{ source, targetIds: ["claude-code"] }]);
    await writeFile(join(realSkills, "slides", "notes.md"), "Local edits");
    const copies = await filesIn(realSkills);

    async function expectPreserved() {
      expect(await filesIn(realSkills)).toEqual(copies);
      expect(await filesIn(oldProfile)).toEqual(original);
      expect(await filesIn(join(profile, "library", "slides"))).toEqual(
        slidesFiles
      );
    }

    async function installCurrent() {
      await runHidden(installer, [], 60_000);
      expect(await installed(pkg.version)).toEqual({ executable, shortcut });
      const instance = await launch(executable);
      expect(
        await instance.evaluate(({ app }) => [app.getVersion(), process.arch])
      ).toEqual([pkg.version, "x64"]);
      const reopened = await instance.firstWindow();
      await openLibrary(reopened);
      await expect(
        reopened.getByRole("listitem", { name: "pdf-tools in Claude Code" })
      ).toBeVisible();
      expect(
        await reopened.evaluate(() => window.loadout.getAppearance())
      ).toBe("light");
      expect(
        await reopened.evaluate(() => window.loadout.listLibrarySkills())
      ).toMatchObject([
        {
          name: "slides",
          source,
          activeTargets: [{ id: "claude-code", copy: "modified" }],
        },
      ]);
      await instance.close();
      await expectPreserved();
    }

    await test.step("Upgrade in place", installCurrent);
    await checkPackagedApp(executable);
    await windows("Remove");
    await expectPreserved();
    await test.step("Reinstall", installCurrent);
    await windows("Remove");
    await expectPreserved();
  } finally {
    await Promise.all([sandbox.close(), github.close()]);
    if (
      existsSync(
        join(
          process.env.LOCALAPPDATA!,
          "Programs",
          "loadout",
          "Uninstall Loadout.exe"
        )
      )
    ) {
      await windows("Remove");
    }
  }
});
