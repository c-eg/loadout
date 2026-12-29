import assert from "node:assert/strict";
import { access, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve, sep } from "node:path";
import { _electron as electron } from "@playwright/test";
import { isolatedElectronEnvironment } from "../../../../e2e/isolated-environment.ts";
import { cleanSandbox, createSandbox, repo, useSandbox } from "./folders.mjs";
import { startFakeGitHub } from "../../../../src/core/testing/fake-github.ts";
import { publish, scenario, seed, showReview, verify } from "./scenarios.mjs";

const script = join(repo, ".agents/skills/loadout-sandbox/scripts/sandbox.mjs");
// Quote for PowerShell on Windows and POSIX shells elsewhere.
const quoted = script.replaceAll(
  "'",
  process.platform === "win32" ? "''" : "'\\''"
);
const command = "node '" + quoted + "'";

function environment(home, github, visible) {
  const isolated = isolatedElectronEnvironment(home);
  // Inherit only the OS settings Electron needs, never tokens or Node hooks.
  const env = Object.fromEntries(
    Object.entries(isolated).filter(([key]) =>
      /^(HOME|USERPROFILE|APPDATA|LOCALAPPDATA|LOADOUT_REAL_TARGETS|SystemRoot|WINDIR|SystemDrive|COMSPEC|PATH|PATHEXT|LANG|LC_ALL|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/i.test(
        key
      )
    )
  );

  return {
    ...env,
    TEMP: home,
    TMP: home,
    TMPDIR: home,
    LOADOUT_HEADLESS: visible ? "0" : "1",
    LOADOUT_GITHUB_API_URL: github.apiBaseUrl,
    LOADOUT_GITHUB_RAW_URL: github.rawBaseUrl,
  };
}

async function run({ root, lock }, plan, action) {
  const entry = join(repo, "out/main/index.js");
  await access(entry).catch(() => {
    throw new Error("Run pnpm build before launching the sandbox.");
  });
  const home = join(root, "home");
  const profile = join(root, "Loadout Development");
  const visible = action === "open";
  const github = await startFakeGitHub();
  let app;

  try {
    publish(github, plan);
    const revision =
      plan.pending && action !== "seed"
        ? publish(github, plan, true)
        : undefined;
    app = await electron.launch({
      colorScheme: null,
      executablePath: createRequire(import.meta.url)("electron"),
      args: [
        "-r",
        join(repo, "scripts/capture-profile.cjs"),
        "-r",
        join(import.meta.dirname, "guard.cjs"),
        entry,
        "--user-data-dir=" + profile,
      ],
      env: { ...environment(home, github, visible), LOADOUT_SESSION: lock },
      cwd: home,
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page.waitForLoadState("load");
    // On Windows app.process() is Playwright's shell, not the Electron main process.
    const pid = await app.evaluate(() => process.pid);
    await access(join(lock, "electron-" + pid));
    const paths = await app.evaluate(({ app: desktop, BrowserWindow }) => [
      desktop.getPath("userData"),
      desktop.getPath("sessionData"),
      desktop.getPath("home"),
      process.env.HOME,
      process.env.USERPROFILE,
      BrowserWindow.getAllWindows()[0].webContents.isOffscreen(),
    ]);
    assert.deepEqual(paths, [profile, profile, home, home, home, !visible]);
    assert.equal(
      await page.evaluate(
        async () => (await window.loadout.getGitHubStatus()).kind
      ),
      "unavailable"
    );
    const targets = await page.evaluate(() => window.loadout.listTargets());
    const folders = {};

    for (const { id, skillsFolder } of targets) {
      assert(
        resolve(skillsFolder).startsWith(home + sep),
        "Unexpected Target path: " + skillsFolder
      );
      folders[id] = skillsFolder;
    }

    if (action === "seed") {
      await seed(page, github, plan, folders);
    }

    if (action === "verify") {
      assert.deepEqual(
        targets
          .filter((t) => t.detected)
          .map((t) => t.id)
          .toSorted(),
        plan.tools
      );
      const dark = await app.evaluate(
        ({ nativeTheme }) => nativeTheme.shouldUseDarkColors
      );
      await page.waitForFunction(
        (expected) =>
          matchMedia("(prefers-color-scheme: dark)").matches === expected,
        dark
      );
      await verify(page, plan, revision);
    }

    if (visible) {
      if (plan.kind === "review") {
        const state = await page.evaluate(() =>
          window.loadout.getLibraryOverview()
        );
        const existing = new Set(
          state.unmanagedSkills
            .filter((s) => s.target.id === "claude-code")
            .map((s) => s.name)
        );

        if (
          !state.skills.length &&
          plan.names.every((name) => existing.has(name))
        ) {
          await showReview(page, plan);
        }
      }

      console.log("Quit Loadout to stop the local fixture.");
      await app.waitForEvent("close", { timeout: 0 });
      app = undefined;
    }
  } finally {
    try {
      await app?.close();
    } finally {
      await github.close();
    }
  }
}

async function main([action, ...args]) {
  if (action === "create") {
    const plan = scenario(args);
    const id = await createSandbox(args, async (session) => {
      const { root, id: key } = session;
      console.log(root);
      console.log(command, "clean", key);
      const home = join(root, "home");
      await mkdir(home);

      if (plan.tools.includes("codex")) {
        await mkdir(join(home, ".codex"));
      }

      if (plan.tools.length) {
        await mkdir(join(home, ".claude"));
      }

      await run(session, plan, "seed");
      await run(session, plan, "verify");
    });

    for (const verb of ["open", "verify"]) {
      console.log(command, verb, id);
    }

    return;
  }

  assert(
    ["open", "verify", "clean"].includes(action) && args.length === 1,
    "Use create SCENARIO [options], open ID, verify ID or clean ID"
  );

  if (action === "clean") {
    return cleanSandbox(args[0]);
  }

  await useSandbox(args[0], (session) =>
    run(session, scenario(session.args), action)
  );
}

await main(process.argv.slice(2));
