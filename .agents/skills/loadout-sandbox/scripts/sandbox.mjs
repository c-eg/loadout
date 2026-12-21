import assert from "node:assert/strict";
import {
  access,
  mkdir,
  readFile,
  realpath,
  rm,
  rmdir,
  writeFile,
  readdir,
  lstat,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { _electron as electron } from "@playwright/test";
import { isolatedElectronEnvironment } from "../../../../e2e/isolated-environment.ts";
import { createTempFolder } from "../../../../scripts/capture-temp-root.ts";
import { startFakeGitHub } from "../../../../src/core/testing/fake-github.ts";
import { publish, scenario, seed, showReview, verify } from "./scenarios.mjs";

const repo = resolve(import.meta.dirname, "../../../..");
const prefix = "loadout-sandbox-";
const command = "node .agents/skills/loadout-sandbox/scripts/sandbox.mjs";
const temp = await realpath(tmpdir());
const marker = "loadout-sandbox.json";

function environment(home, github, visible) {
  const isolated = isolatedElectronEnvironment(home);
  // Inherit only the OS settings Electron needs, never tokens or Node hooks.
  const env = Object.fromEntries(
    Object.entries(isolated).filter(([key]) =>
      /^(HOME|USERPROFILE|APPDATA|LOADOUT_REAL_TARGETS|SystemRoot|WINDIR|SystemDrive|COMSPEC|PATH|PATHEXT|LANG|LC_ALL|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)$/i.test(
        key
      )
    )
  );
  return {
    ...env,
    LOCALAPPDATA: join(home, "AppData", "Local"),
    TEMP: home,
    TMP: home,
    TMPDIR: home,
    LOADOUT_HEADLESS: visible ? "0" : "1",
    LOADOUT_GITHUB_API_URL: github.apiBaseUrl,
    LOADOUT_GITHUB_RAW_URL: github.rawBaseUrl,
  };
}

async function run(root, plan, action) {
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
      executablePath: createRequire(import.meta.url)("electron"),
      args: [
        "-r",
        join(repo, "scripts/capture-profile.cjs"),
        "-r",
        join(import.meta.dirname, "guard.cjs"),
        entry,
        "--user-data-dir=" + profile,
      ],
      env: environment(home, github, visible),
      cwd: home,
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page.waitForLoadState("load");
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
    if (action === "seed") await seed(page, github, plan, folders);
    if (action === "verify") {
      assert.deepEqual(
        targets
          .filter((t) => t.detected)
          .map((t) => t.id)
          .toSorted(),
        plan.tools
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
        )
          await showReview(page, plan);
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

async function main([action, id, ...args]) {
  if (action === "create") {
    const plan = scenario([id, ...args]);
    const folder = await createTempFolder(prefix, temp);
    const root = folder.path;
    const key = root.slice(-6);
    try {
      await mkdir(join(root, "home"));
      if (plan.tools.includes("codex"))
        await mkdir(join(root, "home", ".codex"));
      if (plan.tools.length) await mkdir(join(root, "home", ".claude"));
      await run(root, plan, "seed");
      await run(root, plan, "verify");
      await writeFile(
        join(root, marker),
        JSON.stringify({ root, repo, args: [id, ...args] })
      );
    } catch (error) {
      await folder.remove();
      throw error;
    }
    console.log(root);
    for (const verb of ["open", "verify", "clean"])
      console.log(command, verb, key);
    return;
  }
  assert(
    ["open", "verify", "clean"].includes(action) &&
      args.length === 0 &&
      /^[A-Za-z0-9]{6}$/.test(id),
    "Use create SCENARIO [options], open ID, verify ID or clean ID"
  );
  const root = join(temp, prefix + id);
  assert(
    !(await lstat(root)).isSymbolicLink() && (await realpath(root)) === root,
    "Unexpected sandbox path"
  );
  const saved = JSON.parse(await readFile(join(root, marker), "utf8"));
  assert(
    saved.root === root && saved.repo === repo,
    "Not a sandbox created by this checkout"
  );
  const lock = join(root, "in-use");
  await mkdir(lock).catch((error) => {
    if (error.code === "EEXIST")
      throw new Error("Sandbox in use. Quit Loadout first.");
    throw error;
  });
  try {
    if (action === "clean") {
      await rm(root, { recursive: true, maxRetries: 10, retryDelay: 100 });
      console.log("Removed", root);
      return;
    }
    // Do not reopen a profile or Target redirected outside the sandbox.
    const entries = await readdir(root, {
      recursive: true,
      withFileTypes: true,
    });
    assert(
      !entries.some((e) => e.isSymbolicLink()),
      "Unexpected link inside sandbox"
    );
    await run(root, scenario(saved.args), action);
  } finally {
    await rmdir(lock).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

await main(process.argv.slice(2));
