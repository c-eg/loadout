import { join } from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import { createCoreEngine, currentHostEnvironment } from "../core";
import { registerLoadoutBridgeHandlers } from "./loadout-bridge-handlers";
import { nativeDialogs } from "./native-dialogs";

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: "loadout",
    width: 960,
    height: 700,
    minWidth: 640,
    minHeight: 480,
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
  });
  registerLoadoutBridgeHandlers(ipcMain, { ...engine, ...nativeDialogs });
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
