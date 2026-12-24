import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  Notification,
  shell,
} from "electron";
import {
  createCoreEngine,
  createGitHubConnection,
  currentHostEnvironment,
  gitHubAppClientId,
  gitHubVerificationUrl,
  type CoreEngine,
  type FileManager,
} from "../core";
import { appId } from "../shared/app-identity";
import { previewSourceForRenderer } from "../shared/loadout-bridge";
import {
  desktopPlatform,
  defaultWindowHeight,
  defaultWindowWidth,
  minWindowHeight,
  minWindowWidth,
} from "../shared/window-chrome";
import { gitHubSecretStore } from "./github-secret-store";
import { isHeadlessLaunch, isPlaywrightElectron } from "./headless-mode";
import { registerLoadoutBridgeHandlers } from "./loadout-bridge-handlers";
import { withWindowAppearance } from "./window-appearance";
import {
  applicationMenuTemplate,
  bringToFront,
  changeZoom,
  createLoadoutWindow,
} from "./window-chrome";
import { windowIconFileName } from "./window-icon";
import {
  readWindowSettings,
  registerWindowsTray,
  signInSwitch,
} from "./windows-tray";
import { registerWindowUpdateChecks } from "./window-update-checks";

// Select the profile before Electron starts its session. The old source
// profile was "loadout", including on case-insensitive filesystems.
const profileRoot = app.commandLine.getSwitchValue("user-data-dir")
  ? app.getPath("userData")
  : app.getPath("appData");
const dataDir = join(
  profileRoot,
  app.isPackaged ? "Loadout Desktop" : "Loadout Development"
);
mkdirSync(dataDir, { recursive: true });
app.setPath("userData", dataDir);
app.setPath("sessionData", dataDir);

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

const windowIcon = join(import.meta.dirname, windowIconFileName);
const platform = desktopPlatform(process.platform);

function parseWindowDimension(
  value: string | undefined,
  fallback: number,
  minimum: number
): number {
  if (!value || !/^\d+$/.test(value)) {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum ? parsed : fallback;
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

let restoreWindow: (() => void) | undefined;
let explicitLaunch = false;

async function createMainWindow(engine: CoreEngine, headless: boolean) {
  const windows = platform === "win32" && !headless;
  const signIn =
    platform === "win32" && app.commandLine.hasSwitch(signInSwitch);
  const settings =
    windows || signIn
      ? await readWindowSettings(engine, signIn).catch(() => undefined)
      : undefined;
  // A Run entry can outlive the profile. Require consent before wiring up
  // the launch check, unless another launch has explicitly requested the UI.
  if (signIn && !settings?.startWithWindows && !explicitLaunch) {
    app.quit();
    return;
  }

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

  const contents = window.webContents;
  const rendererUrl = rendererLocation();
  contents.on("will-prevent-unload", (event) => {
    if (tray?.exiting) {
      event.preventDefault();
      return;
    }
    const choice = dialog.showMessageBoxSync(window, {
      type: "warning",
      buttons: ["Keep open", "Leave anyway"],
      defaultId: 0,
      cancelId: 0,
      message: "Skill installations are still in progress",
      detail:
        "Closing or reloading this window discards queued installs and may interrupt the current one.",
    });
    // In Electron, cancelling this event allows the unload to proceed.
    if (choice === 1) event.preventDefault();
  });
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

  // Timed-out Windows toasts can still be activated in Notification Center.
  const notifications = new Set<Notification>();
  const checks = registerWindowUpdateChecks(
    window,
    engine,
    windows
      ? {
          background: () => !window.isVisible() || window.isMinimized(),
          notify(body) {
            if (contents.isDestroyed() || !Notification.isSupported()) return;
            const notification = new Notification({
              title: "Loadout Skill updates",
              body,
              icon: windowIcon,
            });
            notifications.add(notification);
            if (notifications.size > 20)
              notifications.delete(notifications.values().next().value!);
            notification.once("failed", () =>
              notifications.delete(notification)
            );
            notification.once("click", () => {
              notifications.delete(notification);
              tray?.openScreen("updates");
            });
            notification.show();
          },
        }
      : undefined
  );
  if (windows) app.once("before-quit", checks.stop);
  const tray = windows
    ? registerWindowsTray(
        window,
        engine,
        settings,
        windowIcon,
        checks.checkFromTray,
        app.commandLine.getSwitchValue("user-data-dir")
          ? profileRoot
          : undefined
      )
    : undefined;
  if (tray && app.isPackaged) {
    // Setup addresses every profile by PID. Reuse the tray's before-quit
    // handler so pending writes drain even with Close to tray enabled.
    const shutdown = createServer((client) => {
      client.on("error", () => client.destroy());
      client.setTimeout(1000, () => client.destroy());
      client.once("data", (request) => {
        client.destroy();
        if (request[0] === 1) app.quit();
      });
    });
    // If the pipe is unavailable, setup offers manual exit.
    shutdown.on("error", () => shutdown.close());
    shutdown.listen("\\\\.\\pipe\\loadout-quit-" + process.pid);
    window.once("closed", () => shutdown.close());
  }
  if (!headless) {
    window.once("ready-to-show", () => {
      restoreWindow = tray?.restore ?? (() => bringToFront(window));
      if (!tray) return window.show();
      if (explicitLaunch) tray.restore();
      else tray.open(signIn);
    });
  }

  registerLoadoutBridgeHandlers(contents, rendererUrl, {
    ...engine,
    previewSource: previewSourceForRenderer(engine),
    checkForUpdates: checks.checkForUpdates,
    async changeZoom(action) {
      changeZoom(window, action);
    },
    getWindowSettings: tray?.getWindowSettings ?? engine.getWindowSettings,
    setWindowSettings: tray?.setWindowSettings ?? engine.setWindowSettings,
    async copyGitHubCode() {
      clipboard.writeText(await pendingCode());
    },
    async openGitHubVerification() {
      await pendingCode();
      await shell.openExternal(gitHubVerificationUrl);
    },
  });

  window.once("closed", () => {
    restoreWindow = undefined;
    notifications.clear();
    void engine.cancelGitHubSignIn();
  });
  void window.loadURL(rendererUrl);
  return window;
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
  const host = currentHostEnvironment();
  if (!app.isPackaged && process.env.LOADOUT_REAL_TARGETS !== "1") {
    host.sandboxTargetsDir = join(profileRoot, "Loadout Development Targets");
  }
  const core = createCoreEngine({
    dataDir,
    host,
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
  await createMainWindow(engine, headless);

  // On macOS, Loadout keeps running without a window.
  const reopen = () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow(engine, headless);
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
    explicitLaunch = true;
    restoreWindow?.();
  });
  void app.whenReady().then(start);
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
