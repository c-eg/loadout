import { join } from "node:path";
import { app, BrowserWindow, Menu, shell } from "electron";
import {
  createCoreEngine,
  createGitHubConnection,
  currentHostEnvironment,
  gitHubAppClientId,
  type CoreEngine,
  type FileManager,
} from "../core";
import { appId } from "../shared/app-identity";
import { gitHubSecretStore } from "./github-secret-store";
import { isHeadlessLaunch, isPlaywrightElectron } from "./headless-mode";
import { createMainWindow, platform, type Relaunch } from "./main-window";
import { selectProfile } from "./profile";
import { withWindowAppearance } from "./window-appearance";
import { applicationMenuTemplate } from "./window-chrome";
import { windowIcon } from "./window-options";
import { signInSwitch } from "./windows-tray";

const profile = selectProfile();
const relaunch: Relaunch = { explicit: false };

// Match the installer shortcut's AppUserModelID (ADR-0011).
if (app.isPackaged && process.platform === "win32") {
  app.setAppUserModelId(appId);
}

const osFileManager: FileManager = {
  async openFolder(folder) {
    const problem = await shell.openPath(folder);
    if (problem) {
      throw new Error(problem);
    }
  },
};

function gitHubEndpointOverrides() {
  if (app.isPackaged) {
    return {};
  }
  return {
    apiBaseUrl: process.env.LOADOUT_GITHUB_API_URL,
    rawBaseUrl: process.env.LOADOUT_GITHUB_RAW_URL,
  };
}

function openCoreEngine(): Promise<CoreEngine> {
  const host = currentHostEnvironment();
  if (!app.isPackaged && process.env.LOADOUT_REAL_TARGETS !== "1") {
    host.sandboxTargetsDir = join(profile.root, "Loadout Development Targets");
  }
  return withWindowAppearance(
    createCoreEngine({
      dataDir: profile.dataDir,
      host,
      ...createGitHubConnection({
        ...gitHubEndpointOverrides(),
        signIn: {
          clientId: gitHubAppClientId,
          secretStore: gitHubSecretStore(profile.dataDir),
        },
      }),
      fileManager: osFileManager,
      openExternal: (url) => shell.openExternal(url),
    })
  );
}

async function start() {
  const headless = isHeadlessLaunch({
    isPackaged: app.isPackaged,
    env: process.env,
    isPlaywright: isPlaywrightElectron(),
  });
  if (headless) {
    app.dock?.hide();
  } else {
    app.dock?.setIcon(windowIcon);
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      applicationMenuTemplate(platform, { developerTools: !app.isPackaged })
    )
  );
  const engine = await openCoreEngine();
  const openWindow = () =>
    createMainWindow(engine, profile, relaunch, headless);
  await openWindow();

  // On macOS, Loadout keeps running without a window.
  const reopen = () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void openWindow();
    }
  };
  app.on("activate", reopen);
  app.on("second-instance", reopen);
}

// Two running copies would each save the Library from their own view of it and
// lose what the other did. Electron scopes the lock to userData, so select the
// profile first, and remember a relaunch even while the first window is loading.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (argv.includes(`--${signInSwitch}`)) return;
    relaunch.explicit = true;
    relaunch.restore?.();
  });
  void app.whenReady().then(start);
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
