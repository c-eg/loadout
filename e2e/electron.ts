import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  _electron as electron,
  expect,
  type Page,
  type ElectronApplication,
} from "@playwright/test";
import { removeWithTransientLockRetry } from "../src/core/storage/remove-with-retry";
import { windowIconFileName } from "../src/main/window-icon";
import { isolatedElectronEnvironment } from "./isolated-environment";

const mainEntry = join(import.meta.dirname, "..", "out", "main", "index.js");

export async function createElectronSandbox() {
  const root = await mkdtemp(join(tmpdir(), "loadout-e2e-"));
  const homeDir = join(root, "home");
  await mkdir(homeDir);
  const apps: ElectronApplication[] = [];
  return {
    homeDir,
    root,
    env: isolatedElectronEnvironment(homeDir),
    async installClaudeCode() {
      const config = join(homeDir, ".claude");
      await mkdir(config);
      return join(config, "skills");
    },
    async installCursor() {
      await mkdir(join(homeDir, ".cursor"));
    },
    async launch({
      env,
      switches = [],
      preloads = [],
      executablePath,
      defaultProfile = false,
    }: {
      env: Record<string, string>;
      switches?: string[];
      preloads?: string[];
      executablePath?: string;
      defaultProfile?: boolean;
    }) {
      const app = await electron.launch({
        executablePath,
        // Playwright otherwise adds --no-sandbox on Linux.
        chromiumSandbox: Boolean(executablePath),
        cwd: homeDir,
        args: [
          ...(executablePath ? [] : [...preloads, mainEntry]),
          ...(defaultProfile ? [] : [`--user-data-dir=${root}`]),
          ...switches,
        ],
        // Let Electron drive prefers-color-scheme instead of emulating light.
        colorScheme: null,
        env,
      });
      apps.push(app);
      return app;
    },
    async close() {
      try {
        await Promise.all(apps.map((app) => app.close()));
      } finally {
        await removeWithTransientLockRetry(root, {
          recursive: true,
          force: true,
        });
      }
    },
  };
}

export async function expectBrand(app: ElectronApplication, window: Page) {
  const nativeWindow = await app.browserWindow(window);
  await expect(window).toHaveTitle("Library — Loadout");
  await expect
    .poll(() => nativeWindow.evaluate((win) => win.getTitle()))
    .toBe("Library — Loadout");
  const iconSize = await app.evaluate(
    ({ nativeImage, app: application }, icon) => {
      const base = application.isPackaged
        ? application.getAppPath() + "/out/main"
        : application.getAppPath();
      return nativeImage.createFromPath(base + "/" + icon).getSize();
    },
    windowIconFileName
  );
  expect(iconSize).toEqual({ width: 1024, height: 1024 });
  const banner = window.getByRole("banner");
  await expect(banner.getByText("Loadout", { exact: true })).toBeVisible();
  const mark = banner.locator("img");
  await expect(mark).toHaveJSProperty("naturalWidth", 24);
  const favicon = window.locator('link[rel="icon"]');
  const markUrl = new URL((await mark.getAttribute("src"))!, window.url());
  await expect(favicon).toHaveJSProperty("href", markUrl.href);
}

export async function expectNativeControls(
  app: ElectronApplication,
  window: Page
) {
  const nativeWindow = await app.browserWindow(window);
  const tabs = window.getByRole("navigation", { name: "Main" });
  if (process.platform === "darwin") {
    expect(
      await nativeWindow.evaluate((win) => win.getWindowButtonPosition())
    ).toEqual({ x: 16, y: 14 });
  } else {
    expect(await nativeWindow.evaluate((win) => win.isMenuBarVisible())).toBe(
      false
    );
    const controls = await window.evaluate(() => {
      // Chromium's Window Controls Overlay API is missing from TypeScript's DOM.
      const { windowControlsOverlay: overlay } = navigator as Navigator & {
        windowControlsOverlay: {
          visible: boolean;
          getTitlebarAreaRect(): { height: number; right: number };
        };
      };
      const area = overlay.getTitlebarAreaRect();
      return { visible: overlay.visible, height: area.height, end: area.right };
    });
    expect(controls).toMatchObject({ visible: true, height: 32 });
    const tabBox = await tabs.getByRole("button").last().boundingBox();
    expect(tabBox!.x + tabBox!.width).toBeLessThan(controls.end);
  }
}
