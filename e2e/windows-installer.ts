import { access, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test as base } from "@playwright/test";
import pkg from "../package.json" with { type: "json" };
import { runHidden } from "../scripts/hidden-process";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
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
  expectEarlierCopyUnmanaged,
  expectFreshProfile,
  profileEngine,
  seedEarlierProfile,
} from "./profile-fixtures";

async function runPowerShell(
  script: "windows-installation.ps1" | "start-loadout.ps1",
  args: string[],
  env?: NodeJS.ProcessEnv
) {
  const { stdout } = await runHidden(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      // Only this helper process, even on a fresh desktop with Restricted policy.
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(import.meta.dirname, script),
      ...args,
    ],
    120_000,
    env
  );
  return stdout.trim();
}

function installation(
  ...args:
    | ["AssertClean" | "WaitForExit" | "Remove" | "Cleanup"]
    | ["Installed", string]
) {
  return runPowerShell("windows-installation.ps1", args);
}

async function install(
  installer: string,
  version: string
): Promise<{ executable: string; shortcut: string }> {
  // Exercise one-click setup without /S. A lingering process would open a dialog.
  await installation("WaitForExit");
  await runHidden(installer, [], 150_000);
  return JSON.parse(await installation("Installed", version));
}

// Playwright reports teardown failures separately from the original failure.
const test = base.extend<{
  desktop: {
    sandbox: Awaited<ReturnType<typeof createElectronSandbox>>;
    github: FakeGitHub;
  };
}>({
  // Playwright requires destructuring even when no browser fixtures are needed.
  // oxlint-disable-next-line no-empty-pattern
  desktop: async ({}, use) => {
    await installation("AssertClean");
    const sandbox = await createElectronSandbox();
    const github = await startFakeGitHub();
    await use({ sandbox, github });
    try {
      await Promise.all([sandbox.close(), github.close()]);
    } finally {
      await installation("Cleanup");
    }
  },
});

test("Windows upgrades and reinstalls Loadout without disturbing profiles or Target copies", async ({
  desktop,
}) => {
  const baseline = resolve("dist/baseline/Loadout-0.0.0-Windows-x64.exe");
  const installer = resolve(`dist/Loadout-${pkg.version}-Windows-x64.exe`);
  await Promise.all([access(baseline), access(installer)]);
  const { sandbox, github } = desktop;
  const { env, oldProfile, original, realSkills, before } =
    await seedEarlierProfile(sandbox, github);
  const profile = join(sandbox.root, "Loadout Desktop");
  const launch = (executablePath: string) =>
    sandbox.launch({ executablePath, env });
  const { executable, shortcut } = await install(baseline, "0.0.0");
  const first = await launch(executable);
  expect(await first.evaluate(({ app }) => app.getVersion())).toBe("0.0.0");
  const page = await expectFreshProfile(first, profile);
  await setTargetEnabled(page, "Claude Code", true);
  await openLibrary(page);
  await expectEarlierCopyUnmanaged(page);
  await openSettings(page);
  await setAppearance(page, "light");
  await first.close();
  expect(await filesIn(realSkills)).toEqual(before);
  expect(await filesIn(oldProfile)).toEqual(original);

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
    expect(await install(installer, pkg.version)).toEqual({
      executable,
      shortcut,
    });
    const instance = await launch(executable);
    expect(
      await instance.evaluate(({ app }) => [app.getVersion(), process.arch])
    ).toEqual([pkg.version, "x64"]);
    const reopened = await instance.firstWindow();
    await openLibrary(reopened);
    await expectEarlierCopyUnmanaged(reopened);
    expect(await reopened.evaluate(() => window.loadout.getAppearance())).toBe(
      "light"
    );
    expect(
      await reopened.evaluate(() => window.loadout.getUpdateSettings())
    ).toEqual({ frequency: "manual", autoApplyUpdates: false });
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
  await runPowerShell(
    "start-loadout.ps1",
    [shortcut, join(sandbox.root, "start")],
    sandbox.env
  );
  await access(join(sandbox.root, "start", "Loadout Desktop"));
  await checkPackagedApp(executable);
  await installation("Remove");
  await expectPreserved();
  await test.step("Reinstall", installCurrent);
  await installation("Remove");
  await expectPreserved();
});
