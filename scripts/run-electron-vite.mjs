// Interactive dev/start forwards the terminal to Electron Vite.
// oxlint-disable-next-line no-restricted-imports
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

// Electron 45 has no postinstall script; requiring it downloads the binary if missing.
require("electron");

const electronViteDir = path.dirname(
  require.resolve("electron-vite/package.json")
);
const electronViteCli = path.join(electronViteDir, "bin", "electron-vite.js");

let env = { ...process.env };
// Unset ELECTRON_RUN_AS_NODE so terminals hosted inside Electron apps don't
// launch the Electron binary in plain Node mode.
delete env.ELECTRON_RUN_AS_NODE;

// A local fixture belongs to this checkout only. Preview and explicit
// real-target launches keep using the usual development profile.
const fixture = path.resolve(".loadout-dev/repositories.json");
if (
  process.argv[2] === "dev" &&
  env.LOADOUT_REAL_TARGETS !== "1" &&
  existsSync(fixture)
) {
  const { startFakeGitHub } =
    await import("../src/core/testing/fake-github.ts");
  const { isolatedElectronEnvironment } =
    await import("../e2e/isolated-environment.ts");
  const home = path.join(path.dirname(fixture), "home");
  const isolated = isolatedElectronEnvironment(home);
  // Keep the normal interactive/headless choice and development target safeguards.
  delete isolated.LOADOUT_REAL_TARGETS;
  if (env.LOADOUT_HEADLESS === undefined) delete isolated.LOADOUT_HEADLESS;
  env = isolated;
  env.LOCALAPPDATA = path.join(home, "AppData", "Local");
  const github = await startFakeGitHub();
  // Replay commits in order so installed revisions still resolve after restart.
  for (const { repository, files } of JSON.parse(
    readFileSync(fixture, "utf8")
  )) {
    github.publish(repository, { files });
  }
  env.LOADOUT_GITHUB_API_URL = github.apiBaseUrl;
  env.LOADOUT_GITHUB_RAW_URL = github.rawBaseUrl;
  env.ELECTRON_ENTRY = path.join(import.meta.dirname, "dev-sandbox.mjs");
  console.log("Using local Loadout sandbox:", path.dirname(fixture));
}

const child = spawn(
  process.execPath,
  [electronViteCli, ...process.argv.slice(2)],
  {
    stdio: "inherit",
    env,
  }
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
