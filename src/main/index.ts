import { join } from "node:path";
import { app, BrowserWindow, ipcMain, shell } from "electron";
import {
  createCoreEngine,
  createGitHubSourceAdapter,
  currentHostEnvironment,
  type FileManager,
} from "../core";
import { registerLoadoutBridgeHandlers } from "./loadout-bridge-handlers";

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

function createMainWindow(): BrowserWindow {
  const { width, height } = initialWindowSize();
  const window = new BrowserWindow({
    title: "loadout",
    width,
    height,
    minWidth: minWindowWidth,
    minHeight: minWindowHeight,
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  window.once("ready-to-show", () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (!app.isPackaged && devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(join(import.meta.dirname, "../renderer/index.html"));
  }

  return window;
}

void app.whenReady().then(() => {
  const engine = createCoreEngine({
    dataDir: app.getPath("userData"),
    host: currentHostEnvironment(),
    sourceAdapter: createGitHubSourceAdapter(gitHubEndpointOverrides()),
    fileManager: osFileManager,
  });
  registerLoadoutBridgeHandlers(ipcMain, engine);
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
