import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { expect, test as base } from "@playwright/test";
import pkg from "../package.json" with { type: "json" };
import { runHidden } from "../scripts/hidden-process";
import {
  startFakeGitHub,
  type FakeGitHub,
} from "../src/core/testing/fake-github";
import { renameWithTransientLockRetry } from "../src/core/storage/atomic-rename";
import { filesIn, removePath } from "../src/core/testing/folder-files";
import { slidesFiles } from "../src/core/testing/skill-fixtures";
import { createElectronSandbox } from "./electron";
import {
  openLibrary,
  openSettings,
  setAppearance,
  setSwitch,
  setTargetEnabled,
} from "./loadout-ui";
import { checkPackagedApp } from "./packaged-smoke";
import {
  connectWithFixture,
  expectConnected,
  expectEarlierCopyUnmanaged,
  expectFreshProfile,
  gitHubConnectionFile,
  seedClaudeSkill,
  seedEarlierProfile,
  withFakeGh,
} from "./profiles";

async function runPowerShell(
  script:
    "windows-installation.ps1" | "windows-wizard.ps1" | "start-loadout.ps1",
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
    180_000,
    env
  );

  return stdout.trim();
}

function installation(action: "AssertClean" | "Remove" | "Cleanup") {
  return runPowerShell("windows-installation.ps1", [action]);
}

async function install(
  installer: string,
  version: string,
  location: "Custom" | "Remembered" | "Moved" | "Default"
): Promise<{ executable: string; shortcut: string }> {
  const result = await runPowerShell("windows-installation.ps1", [
    "Install",
    installer,
    version,
    location,
  ]);

  return JSON.parse(result);
}

async function seedSlides(
  dataDir: string,
  homeDir: string,
  env: Record<string, string>,
  github: FakeGitHub
) {
  const { engine, source } = await seedClaudeSkill({
    dataDir,
    homeDir,
    env,
    github,
    repository: "acme/slides",
    files: slidesFiles,
  });
  await engine.setUpdateSettings({
    frequency: "manual",
    autoApplyUpdates: false,
  });

  return source;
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
  const { oldProfile, original, realSkills, before, ...earlier } =
    await seedEarlierProfile(sandbox, github);
  const { env } = await withFakeGh(sandbox, earlier.env);
  const profile = join(sandbox.root, "Loadout Desktop");

  function launch(executablePath: string) {
    return sandbox.launch({ executablePath, env });
  }

  const { executable, shortcut } = await install(baseline, "0.0.0", "Custom");
  const upgraded = join(dirname(executable), "Loadout App.exe");
  const first = await launch(executable);
  expect(await first.evaluate(({ app }) => app.getVersion())).toBe("0.0.0");
  const page = await expectFreshProfile(first, profile);
  await setTargetEnabled(page, "Claude Code", true);
  await openLibrary(page);
  await expectEarlierCopyUnmanaged(page);
  await openSettings(page);
  await setAppearance(page, "light");
  await connectWithFixture(first);

  // This suite runs only on disposable desktops. Exercise the real Run key,
  // including the arguments Windows needs to select this temporary profile.
  async function startup(): Promise<{ command: string; approval: string }> {
    return JSON.parse(
      await runPowerShell("windows-installation.ps1", ["Startup"])
    );
  }

  function loginItems() {
    return first.evaluate(({ app }) => app.getLoginItemSettings().launchItems);
  }

  expect(await loginItems()).toEqual([]);

  try {
    await setSwitch(page, "Start Loadout with Windows", true);
    expect(await loginItems()).toMatchObject([
      {
        name: "Loadout",
        enabled: true,
        scope: "user",
      },
    ]);
  } finally {
    await setSwitch(page, "Start Loadout with Windows", false);
  }

  expect(await loginItems()).toEqual([]);
  await setSwitch(page, "Minimise to tray", true);
  await setSwitch(page, "Start Loadout with Windows", true);
  // Read the actual command. Electron can omit switches from launchItems.args.
  const args = [`--user-data-dir=${sandbox.root}`, "--loadout-sign-in"];
  const enabled = await startup();
  expect(enabled.command.replaceAll('"', "")).toBe(
    [executable, ...args].join(" ")
  );
  await first.evaluate(
    ({ app }, loginArgs) =>
      app.setLoginItemSettings({
        name: "Loadout",
        openAtLogin: true,
        enabled: false,
        args: loginArgs,
      }),
    args
  );
  const disabled = await startup();
  expect(disabled.command).toBe(enabled.command);
  expect(disabled.approval).toMatch(/^3,/);
  await first.close();
  expect(await filesIn(realSkills)).toEqual(before);
  expect(await filesIn(oldProfile)).toEqual(original);

  // Packaged Loadout ignores test endpoints. Seed via the Core Engine while
  // the app is closed, then verify through the installed preload and UI.
  const source = await seedSlides(profile, sandbox.homeDir, env, github);
  await writeFile(join(realSkills, "slides", "notes.md"), "Local edits");
  const copies = await filesIn(realSkills);

  async function expectPreserved() {
    expect(await filesIn(realSkills)).toEqual(copies);
    expect(await filesIn(oldProfile)).toEqual(original);
    expect(await filesIn(join(profile, "library", "slides"))).toEqual(
      slidesFiles
    );
  }

  async function installCurrent(location: "Remembered" | "Default") {
    const current = await install(installer, pkg.version, location);
    expect(current.shortcut).toBe(shortcut);

    if (location === "Remembered") {
      expect(current.executable).toBe(upgraded);
    }

    const instance = await launch(current.executable);
    expect(
      await instance.evaluate(({ app }) => [app.getVersion(), process.arch])
    ).toEqual([pkg.version, "x64"]);
    const reopened = await instance.firstWindow();
    await openSettings(reopened);
    await expectConnected(reopened);
    await openLibrary(reopened);
    expect(
      await reopened.evaluate(() => window.loadout.getWindowSettings())
    ).toEqual({
      startWithWindows: location === "Remembered",
      minimiseToTray: true,
      closeToTray: false,
    });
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

  const background = await launch(executable);
  const trayWindow = await background.browserWindow(
    await background.firstWindow()
  );
  await trayWindow.evaluate((win) => win.minimize());
  await expect
    .poll(() => trayWindow.evaluate((win) => win.isVisible()))
    .toBe(false);
  const exited = background.waitForEvent("close", { timeout: 60_000 });
  await test.step("Upgrade in the chosen folder", () =>
    installCurrent("Remembered"));
  await exited;
  expect(await startup()).toEqual({
    command: disabled.command.replace(executable, upgraded),
    approval: disabled.approval,
  });
  await runPowerShell(
    "start-loadout.ps1",
    [shortcut, join(sandbox.root, "start")],
    sandbox.env
  );
  await access(join(sandbox.root, "start", "Loadout Desktop"));
  await checkPackagedApp(upgraded);
  await test.step("Move the installation with startup disabled in Windows", async () => {
    const moved = await install(installer, pkg.version, "Moved");
    expect(moved.executable).not.toBe(upgraded);
    expect(await startup()).toEqual({
      command: disabled.command.replace(executable, moved.executable),
      approval: disabled.approval,
    });
  });
  await installation("Remove");
  await expectPreserved();
  await test.step("Reinstall in the default folder", () =>
    installCurrent("Default"));
  await installation("Remove");
  await expectPreserved();
});

type WizardStep =
  | [scenario: "Upgrade" | "Downgrade" | "Decline" | "Repair", from: string]
  | [scenario: "Replace", from?: string]
  | [
      scenario:
        | "Install"
        | "Reinstall"
        | "Conflict"
        | "CheckConflict"
        | "Consent"
        | "Drain"
        | "Keep"
        | "Delete"
        | "DeleteRunning"
        | "Run"
        | "LockedApp"
        | "LockedCache"
        | "LegacyReplacement"
        | "Timeout"
        | "BlockedRepair",
    ];

function missing(path: string) {
  return expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
}

test("the native Windows wizards protect the default profile, AI Tools and custom shortcuts", async ({
  desktop,
}, info) => {
  const { sandbox, github } = desktop;
  const { realSkills, oldProfile, original, ...earlier } =
    await seedEarlierProfile(sandbox, github);
  const { env } = await withFakeGh(sandbox, earlier.env);
  const installer = resolve(`dist/Loadout-${pkg.version}-Windows-x64.exe`);
  const baseline = resolve("dist/baseline/Loadout-0.0.0-Windows-x64.exe");
  const evidence = info.outputPath("wizard");
  await mkdir(evidence, { recursive: true });

  function wizard(...[scenario, from]: WizardStep) {
    const older = ["Install", "Decline", "Downgrade", "Repair"].includes(
      scenario
    );

    return test.step(scenario, () =>
      runPowerShell("windows-wizard.ps1", [
        older ? baseline : installer,
        older ? "0.0.0" : pkg.version,
        evidence,
        scenario,
        ...(from ? [from] : []),
      ])
    );
  }

  const roaming = process.env.APPDATA!;
  const profile = join(roaming, "Loadout Desktop");
  const cache = join(process.env.LOCALAPPDATA!, "loadout-updater");
  const folder = join(process.env.LOCALAPPDATA!, "Programs", "loadout");
  const executablePath = join(folder, "Loadout App.exe");

  // Windows resolves Electron's appData from the sandbox's USERPROFILE.
  // Point Loadout at the same roaming folder the uninstaller manages while
  // keeping AI Tool discovery inside the temporary home.
  function launch() {
    return sandbox.launch({ executablePath, profileRoot: roaming, env });
  }

  await wizard("Install");
  await wizard("Upgrade", "0.0.0");
  await wizard("Replace", "0.2.0-rc.1");
  await wizard("Replace");
  await wizard("Reinstall");
  await wizard("Conflict");
  const instance = await launch();
  const page = await expectFreshProfile(instance, profile);
  await openSettings(page);
  await setAppearance(page, "light");
  await connectWithFixture(instance);
  await wizard("Decline", pkg.version);
  await wizard("Consent");
  await expectConnected(page);
  await instance.close();
  await seedSlides(profile, sandbox.homeDir, env, github);
  const login = await readFile(join(profile, gitHubConnectionFile));
  await wizard("LockedApp");
  const nested = join(cache, "work", "Loadout Desktop");
  await mkdir(nested, { recursive: true });
  await writeFile(join(nested, gitHubConnectionFile), "custom fixture");
  const protectedFiles = await filesIn(nested);
  await wizard("LockedCache");
  await wizard("CheckConflict");
  expect(await readFile(join(profile, gitHubConnectionFile))).toEqual(login);
  await install(installer, pkg.version, "Default");
  await wizard("LegacyReplacement");
  expect(await readFile(join(profile, gitHubConnectionFile))).toEqual(login);
  await install(installer, pkg.version, "Default");
  await wizard("Keep");
  expect(await filesIn(nested)).toEqual(protectedFiles);
  await missing(join(cache, "installer.exe"));
  await removePath(cache);
  await install(installer, pkg.version, "Default");
  const reopened = await launch();
  const settings = await reopened.firstWindow();
  await openSettings(settings);
  await expectConnected(settings);
  expect(await settings.evaluate(() => window.loadout.getAppearance())).toBe(
    "light"
  );
  // Hold the real GitHub download across the shutdown request. A forced
  // exit or a window close would leave the original Skill on disk.
  const revised = { ...slidesFiles, "new.txt": "finished before exit" };
  const { commitSha } = github.publish("acme/slides", { files: revised });
  await reopened.evaluate(
    ({ app }, { api, raw }) => {
      const request = globalThis.fetch;
      const quitting = new Promise<void>((release) =>
        app.once("before-quit", () => release())
      );
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));

        if (
          url.hostname === "raw.githubusercontent.com" ||
          url.pathname.includes("/git/blobs/")
        ) {
          process.env.LOADOUT_FIXTURE_DOWNLOADING = "1";
          await quitting;
        }

        const endpoint = url.hostname === "api.github.com" ? api : raw;

        return request(endpoint + url.pathname + url.search, init);
      };
    },
    { api: github.apiBaseUrl, raw: github.rawBaseUrl }
  );
  await settings.evaluate(() => window.loadout.checkForUpdates());
  await settings.evaluate((sha) => {
    void window.loadout.updateSkills([{ skillName: "slides", commitSha: sha }]);
  }, commitSha);
  await expect
    .poll(() =>
      reopened.evaluate(() => process.env.LOADOUT_FIXTURE_DOWNLOADING)
    )
    .toBe("1");
  await wizard("Drain");
  expect(await filesIn(join(realSkills, "slides"))).toEqual(revised);
  const copies = await filesIn(realSkills);

  await wizard("Timeout");
  await install(baseline, "0.0.0", "Default");
  await renameWithTransientLockRetry(
    folder,
    join(sandbox.root, "silent-repair"),
    { overwrite: "forbid" }
  );
  await install(installer, pkg.version, "Default");
  await wizard("Downgrade", pkg.version);
  await wizard("Upgrade", "0.0.0");
  await renameWithTransientLockRetry(
    folder,
    join(sandbox.root, "missing-install"),
    { overwrite: "forbid" }
  );
  await mkdir(folder);
  await writeFile(join(folder, "keep.txt"), "keep");
  // Only the registered executable shows that a folder is still Loadout's.
  const unrelated = join(folder, "Loadout.exe");
  await writeFile(unrelated, "keep");
  await wizard("BlockedRepair");
  await removePath(unrelated);
  await wizard("Repair", pkg.version);
  await removePath(folder);
  expect(await filesIn(join(profile, "library", "slides"))).toEqual(revised);
  const example = join(profile, "library", "slides", "examples", "sample");
  await mkdir(example, { recursive: true });
  await writeFile(join(example, "SKILL.md"), "Nested example");
  await wizard("Delete");
  await missing(profile);
  await missing(cache);
  expect(await filesIn(realSkills)).toEqual(copies);
  expect(await filesIn(oldProfile)).toEqual(original);
  await install(installer, pkg.version, "Default");
  const fresh = await launch();
  const targets = await expectFreshProfile(fresh, profile);
  await setTargetEnabled(targets, "Claude Code", true);
  await openLibrary(targets);
  await expectEarlierCopyUnmanaged(targets);
  await expect(
    targets
      .getByRole("region", { name: "Added outside Loadout" })
      .getByRole("listitem", { name: /^slides/ })
  ).toBeVisible();
  await fresh.close();
  await wizard("Run");
  await wizard("DeleteRunning");
  expect(await filesIn(realSkills)).toEqual(copies);
});
