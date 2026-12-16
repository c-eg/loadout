import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, clipboard, Menu, shell } from "electron";
import {
  createCoreEngine,
  createGitHubConnection,
  currentHostEnvironment,
  gitHubAppClientId,
  gitHubVerificationUrl,
  type CoreEngine,
  type FileManager,
} from "../core";
import { desktopPlatform } from "../shared/window-chrome";
import { gitHubSecretStore } from "./github-secret-store";
import { isHeadlessLaunch, isPlaywrightElectron } from "./headless-mode";
import { registerLoadoutBridgeHandlers } from "./loadout-bridge-handlers";
import { withWindowAppearance } from "./window-appearance";
import { applicationMenuTemplate, createLoadoutWindow } from "./window-chrome";
import { windowIconFileName } from "./window-icon";
import { registerWindowUpdateChecks } from "./window-update-checks";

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

const defaultWindowWidth = 960;
const defaultWindowHeight = 700;
const minWindowWidth = 640;
const minWindowHeight = 480;
const windowIcon = join(import.meta.dirname, windowIconFileName);
const platform = desktopPlatform(process.platform);

function parseWindowDimension(
  value: string | undefined,
  fallback: number,
  minimum: number
): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback;
}

function initialWindowSize(): { width: number; height: number } {
  if (app.isPackaged) {
    return { width: defaultWindowWidth, height: defaultWindowHeight };
  }
  return {
    width: parseWindowDimension(
      process.env.LOADOUT_WINDOW_WIDTH,
      defaultWindowWidth,
      minWindowWidth
    ),
    height: parseWindowDimension(
      process.env.LOADOUT_WINDOW_HEIGHT,
      defaultWindowHeight,
      minWindowHeight
    ),
  };
}

function rendererLocation() {
  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devServerUrl) {
    const url = new URL(devServerUrl);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      return url.href;
    throw new Error("The Loadout development server must run locally.");
  }
  return pathToFileURL(join(import.meta.dirname, "../renderer/index.html"))
    .href;
}

function createMainWindow(
  engine: CoreEngine,
  headless: boolean
): BrowserWindow {
  const { width, height } = initialWindowSize();
  const window = createLoadoutWindow(
    {
      title: "Loadout",
      icon: windowIcon,
      width,
      height,
      minWidth: minWindowWidth,
      minHeight: minWindowHeight,
      show: false,
      ...(headless && {
        skipTaskbar: true,
        focusable: false,
      }),
      webPreferences: {
        preload: join(import.meta.dirname, "../preload/index.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        ...(headless && {
          offscreen: true,
          backgroundThrottling: false,
        }),
      },
    },
    platform
  );

  if (!headless) {
    window.once("ready-to-show", () => window.show());
  }
  const contents = window.webContents;
  const rendererUrl = rendererLocation();
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false)
  );

  async function pendingCode() {
    const status = await engine.getGitHubStatus();
    if (status.kind !== "pending")
      throw new Error("Start GitHub sign-in again to get a new code.");
    return status.userCode;
  }

  registerLoadoutBridgeHandlers(contents, rendererUrl, {
    ...engine,
    async copyGitHubCode() {
      clipboard.writeText(await pendingCode());
    },
    async openGitHubVerification() {
      await pendingCode();
      await shell.openExternal(gitHubVerificationUrl);
    },
  });

  registerWindowUpdateChecks(window, engine);
  window.once("closed", () => {
    void engine.cancelGitHubSignIn();
  });
  void window.loadURL(rendererUrl);
  return window;
}

void app.whenReady().then(async () => {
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
  const dataDir = app.getPath("userData");
  const core = createCoreEngine({
    dataDir,
    host: currentHostEnvironment(),
    ...createGitHubConnection({
      ...gitHubEndpointOverrides(),
      signIn: {
        clientId: gitHubAppClientId,
        secretStore: gitHubSecretStore(dataDir),
      },
    }),
    fileManager: osFileManager,
    openExternal: (url) => shell.openExternal(url),
  });
  const engine = await withWindowAppearance(core);
  createMainWindow(engine, headless);

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(engine, headless);
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
