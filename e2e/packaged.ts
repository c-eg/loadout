import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import {
  defaultWindowHeight,
  defaultWindowWidth,
  desktopPlatform,
} from "../src/shared/window-chrome";
import {
  createElectronSandbox,
  expectBrand,
  expectNativeControls,
} from "./electron";
import { openLibrary, openSettings, openTargets } from "./loadout-ui";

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
  const sandbox = await createElectronSandbox();
  const launch = () =>
    sandbox.launch({
      executablePath,
      switches: ["--force-device-scale-factor=1"],
      env: {
        ...sandbox.env,
        LOADOUT_HEADLESS: "1",
        LOADOUT_WINDOW_WIDTH: "640",
        LOADOUT_WINDOW_HEIGHT: "480",
        ELECTRON_RENDERER_URL: "http://127.0.0.1:1/",
        LOADOUT_GITHUB_API_URL: "http://127.0.0.1:1/api",
        LOADOUT_GITHUB_RAW_URL: "http://127.0.0.1:1/raw",
        LOADOUT_REAL_TARGETS: "0",
      },
    });
  try {
    const claude = join(sandbox.homeDir, ".claude");
    await mkdir(claude);
    const app = await launch();
    expect(
      await app.evaluate(({ app: application }) => ({
        packaged: application.isPackaged,
        name: application.getName(),
        profile: application.getPath("userData"),
      }))
    ).toEqual({
      packaged: true,
      name: "Loadout",
      profile: join(sandbox.root, "Loadout Desktop"),
    });
    const page = await app.firstWindow();
    await openLibrary(page);
    expect(page.url()).toMatch(/^file:/);
    await expectBrand(app, page);
    const native = await app.browserWindow(page);
    await expect
      .poll(() => native.evaluate((win) => win.isVisible()))
      .toBe(true);
    expect(await native.evaluate((win) => win.getSize())).toEqual([
      defaultWindowWidth,
      defaultWindowHeight,
    ]);
    await expectNativeControls(app, page);

    await openTargets(page);
    await expect(
      page
        .getByRole("region", { name: "Detected on this computer" })
        .getByText(join(claude, "skills"))
    ).toBeVisible();
    await openSettings(page);
    // Either development endpoint would disable sign-in, even before
    // requesting a device code. Check the status over the packaged preload.
    expect(await page.evaluate(() => window.loadout.getGitHubStatus())).toEqual(
      { kind: "signed-out" }
    );
    const system = page.getByRole("radio", { name: "System" });
    await expect(system).toBeChecked();
    await page.getByRole("radio", { name: "Dark" }).check();
    await expect(system).toBeEnabled();
    await app.close();

    const restarted = await launch();
    const reopened = await restarted.firstWindow();
    await openSettings(reopened);
    await expect(reopened.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(
      await restarted.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
    ).toBe("dark");
  } finally {
    await sandbox.close();
  }
});
