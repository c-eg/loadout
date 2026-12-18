import { resolve } from "node:path";
import { test } from "@playwright/test";
import { desktopPlatform } from "../src/shared/window-chrome";
import { expectPackagedLoadout } from "./packaged-smoke";

const defaultExecutable = {
  win32: "dist/win-unpacked/Loadout.exe",
  darwin: `dist/mac${process.arch === "arm64" ? "-arm64" : ""}/Loadout.app/Contents/MacOS/Loadout`,
  linux: "dist/linux-unpacked/loadout",
};

test("packaged Loadout ignores development overrides and keeps Appearance after restart", async () => {
  const executablePath = resolve(
    process.env.LOADOUT_EXECUTABLE ||
      defaultExecutable[desktopPlatform(process.platform)]
  );
  await expectPackagedLoadout(executablePath);
});
