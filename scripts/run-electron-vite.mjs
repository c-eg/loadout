// Interactive dev/start forwards the terminal to Electron Vite.
// oxlint-disable-next-line no-restricted-imports
import { spawn } from "node:child_process";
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

const args = process.argv.slice(2);
let testData;

// Even a shell configured for real Targets gets a disposable development launch.
if (args[0] === "dev") {
  const option = args[1];
  const own = option === "--fixture";
  const name = option?.startsWith("-") ? undefined : option;

  if (own || name) {
    args.splice(1, 1);
  }

  const { runnerImport } = await import("vite");
  const { module } = await runnerImport(
    path.join(import.meta.dirname, "dev-fixture.ts"),
    { configFile: false, logLevel: "error" }
  );

  try {
    testData = own
      ? await module.openDevFixture(
          path.join(import.meta.dirname, "../.loadout-dev")
        )
      : await module.openSampleData(name);
  } catch (error) {
    console.error(`Loadout didn't open its test data: ${error.message}`);
    process.exit(1);
  }

  env = testData.env;
  console.log("Using temporary test data in", env.LOADOUT_DEV_DATA);
  // Ctrl+C reaches Electron Vite too. Wait for it, then delete the copy.
  process.on("SIGINT", () => {});
}

const child = spawn(process.execPath, [electronViteCli, ...args], {
  stdio: "inherit",
  env,
});

async function finish(code, signal) {
  await testData?.close().catch((error) => {
    console.error(`Couldn't delete the test data: ${error.message}`);
  });

  if (signal) {
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);

    return;
  }

  process.exit(code ?? 1);
}

child.on("exit", (code, signal) => void finish(code, signal));
