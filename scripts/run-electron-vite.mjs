// Interactive dev/start forwards the terminal to Electron Vite.
// oxlint-disable-next-line no-restricted-imports
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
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

// Plain `pnpm dev` opens this checkout's own test data, if it has any. Preview,
// real Targets and electron-vite's options keep the usual development profile.
const fixture = path.join(import.meta.dirname, "../.loadout-dev");
if (
  process.argv.slice(2).join(" ") === "dev" &&
  process.env.LOADOUT_REAL_TARGETS !== "1" &&
  existsSync(path.join(fixture, "repositories.json"))
) {
  const { runnerImport } = await import("vite");
  const { module } = await runnerImport(
    path.join(import.meta.dirname, "dev-fixture.ts"),
    { configFile: false, logLevel: "error" }
  );
  try {
    env = await module.openDevFixture(fixture);
  } catch (error) {
    console.error(`Loadout didn't open its test data: ${error.message}`);
    process.exit(1);
  }
  console.log("Using the test data in", fixture);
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
