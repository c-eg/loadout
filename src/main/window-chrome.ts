import {
  BrowserWindow,
  nativeTheme,
  type BaseWindow,
  type BrowserWindowConstructorOptions,
  type MenuItemConstructorOptions,
} from "electron";
import { topBarHeight, type DesktopPlatform } from "../shared/window-chrome";

// Match the renderer's --surface and --text before Chromium paints its first
// frame, so a dark launch never flashes white.
const themes = {
  dark: { background: "#17171b", symbols: "#ececf1" },
  light: { background: "#f7f7f8", symbols: "#1c1c21" },
};
// Fully transparent overlays fall back to an opaque one on some Linux desktops.
const transparentOverlay = "#01000000";
const trafficLightHeight = 16;
const trafficLightInset = 16;

function currentTheme() {
  return nativeTheme.shouldUseDarkColors ? themes.dark : themes.light;
}

// The top bar is sized in CSS pixels, so it grows and shrinks with page zoom.
function windowControls(platform: DesktopPlatform, zoomFactor: number) {
  const barHeight = topBarHeight * zoomFactor;
  if (platform === "darwin") {
    return {
      trafficLightPosition: {
        x: trafficLightInset,
        y: Math.round((barHeight - trafficLightHeight) / 2),
      },
    };
  }
  return {
    titleBarOverlay: {
      color: transparentOverlay,
      symbolColor: currentTheme().symbols,
      height: Math.round(barHeight),
    },
  };
}

function fitWindowChrome(window: BrowserWindow, platform: DesktopPlatform) {
  window.setBackgroundColor(currentTheme().background);
  const controls = windowControls(platform, window.webContents.getZoomFactor());
  if (controls.trafficLightPosition) {
    window.setWindowButtonPosition(controls.trafficLightPosition);
  } else {
    window.setTitleBarOverlay(controls.titleBarOverlay);
  }
}

export function createLoadoutWindow(
  options: BrowserWindowConstructorOptions,
  platform: DesktopPlatform
): BrowserWindow {
  const window = new BrowserWindow({
    ...options,
    ...windowControls(platform, 1),
    titleBarStyle: platform === "darwin" ? "hiddenInset" : "hidden",
    backgroundColor: currentTheme().background,
  });
  // The top bar replaces the menu bar. Its shortcuts still work while hidden.
  if (platform !== "darwin") window.setMenuBarVisibility(false);
  const fit = () => fitWindowChrome(window, platform);
  // Chromium can restore an earlier zoom level for the page.
  window.webContents.on("did-finish-load", fit);
  nativeTheme.on("updated", fit);
  window.once("closed", () => nativeTheme.off("updated", fit));
  return window;
}

function zoomItems(platform: DesktopPlatform): MenuItemConstructorOptions[] {
  // Same steps and shortcuts as Electron's zoom roles, which can't tell
  // Loadout to move the window controls.
  function zoom(change: (level: number) => number) {
    return (_item: unknown, window: BaseWindow | undefined) => {
      if (!(window instanceof BrowserWindow)) return;
      window.webContents.zoomLevel = change(window.webContents.zoomLevel);
      fitWindowChrome(window, platform);
    };
  }
  return [
    {
      label: "Actual Size",
      accelerator: "CommandOrControl+0",
      click: zoom(() => 0),
    },
    {
      label: "Zoom In",
      accelerator: "CommandOrControl+Plus",
      click: zoom((level) => level + 0.5),
    },
    {
      label: "Zoom Out",
      accelerator: "CommandOrControl+-",
      click: zoom((level) => level - 0.5),
    },
  ];
}

export function applicationMenuTemplate(
  platform: DesktopPlatform,
  { developerTools = false } = {}
): MenuItemConstructorOptions[] {
  const edit: MenuItemConstructorOptions = {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ],
  };
  const view: MenuItemConstructorOptions = {
    label: "View",
    submenu: [
      ...(developerTools
        ? ([
            { role: "reload" },
            { role: "forceReload" },
            { role: "toggleDevTools" },
            { type: "separator" },
          ] as const)
        : []),
      ...zoomItems(platform),
      ...(platform === "darwin"
        ? ([{ type: "separator" }, { role: "togglefullscreen" }] as const)
        : []),
    ],
  };
  return platform === "darwin"
    ? [{ role: "appMenu" }, edit, view, { role: "windowMenu" }]
    : [edit, view];
}
