// Interactive dev/start forwards the terminal to Electron Vite.
// oxlint-disable-next-line no-restricted-imports
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { constants } from "node:os";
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

const [command, ...options] = process.argv.slice(2);
let args = options;
let testData;
let child;
let interrupted;

function interrupt(signal) {
  interrupted = signal;

  // Windows sends console events to the entire group. Killing Vite directly
  // there would bypass its own handler and leave Electron running.
  if (
    process.platform !== "win32" &&
    child?.exitCode === null &&
    child.signalCode === null
  ) {
    child.kill(signal);
  }
}

async function prepare() {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => interrupt(signal));
  }

  const { runnerImport } = await import("vite");
  const { module } = await runnerImport(
    path.join(import.meta.dirname, "dev-fixture.ts"),
    { configFile: false, logLevel: "error" }
  );
  const launch = await module.prepareDev(options);
  testData = launch.fixture;
  env = testData.env;
  args = launch.args;
  console.log("Using temporary test data in", env.LOADOUT_DEV_DATA);
}

async function run() {
  if (command === "dev") {
    await prepare();
  }

  if (interrupted) {
    return;
  }

  child = spawn(process.execPath, [electronViteCli, command, ...args], {
    stdio: "inherit",
    env,
  });
  const [code, signal] = await once(child, "exit");
  interrupted ??= signal;
  process.exitCode = code ?? 1;
}

try {
  await run();
} catch (error) {
  console.error(`Loadout couldn't start: ${error.message}`);
  process.exitCode = 1;
} finally {
  await testData?.close().catch((error) => {
    console.error(`Couldn't delete the test data: ${error.message}`);
    process.exitCode = 1;
  });
}

if (interrupted) {
  process.exitCode = 128 + constants.signals[interrupted];
}
