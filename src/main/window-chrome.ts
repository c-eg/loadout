import {
  BrowserWindow,
  nativeTheme,
  type BaseWindow,
  type BrowserWindowConstructorOptions,
  type MenuItemConstructorOptions,
} from "electron";
import { topBarHeight, type DesktopPlatform } from "../shared/window-chrome";
import type { ZoomAction } from "../shared/loadout-bridge";

// Match the renderer's --surface and --text before Chromium paints its first
// frame, so a dark launch never flashes white.
const themes = {
  dark: { background: "#17171b", symbols: "#ececf1" },
  light: { background: "#f7f7f8", symbols: "#1c1c21" },
};
// Fully transparent overlays fall back to an opaque one on some Linux desktops.
const transparentOverlay = "#01000000";
// Windows' standard caption button height. Page zoom doesn't change it, and the
// top bar never gets shorter, which also leaves room around the traffic lights.
const captionButtonHeight = 32;
// macOS fixes the traffic lights' size, whatever the page's zoom.
const trafficLights = { x: 16, width: 54, height: 16 };

// Each Loadout window's way of fitting its native chrome to the page again.
const refits = new WeakMap<BaseWindow, () => void>();

function currentTheme() {
  return nativeTheme.shouldUseDarkColors ? themes.dark : themes.light;
}

// The top bar is sized in CSS pixels, so it grows and shrinks with page zoom.
// The window controls stay inside it.
function windowControlOptions(platform: DesktopPlatform, zoomFactor: number) {
  const barHeight = Math.max(topBarHeight * zoomFactor, captionButtonHeight);

  if (platform === "darwin") {
    return {
      trafficLightPosition: {
        x: trafficLights.x,
        y: Math.round((barHeight - trafficLights.height) / 2),
      },
    };
  }

  return {
    titleBarOverlay: {
      color: transparentOverlay,
      symbolColor: currentTheme().symbols,
      height: captionButtonHeight,
    },
  };
}

export function bringToFront(window: BrowserWindow) {
  if (window.isMinimized()) {
    window.restore();
  }

  window.show();
  window.focus();
}

export function createLoadoutWindow(
  options: BrowserWindowConstructorOptions,
  platform: DesktopPlatform
): BrowserWindow {
  const window = new BrowserWindow({
    ...options,
    ...windowControlOptions(platform, 1),
    titleBarStyle: platform === "darwin" ? "hiddenInset" : "hidden",
    backgroundColor: currentTheme().background,
  });

  // The top bar replaces the menu bar. Its shortcuts still work while hidden.
  if (platform !== "darwin") {
    window.setMenuBarVisibility(false);
  }

  const contents = window.webContents;

  // Tells the top bar, in its zoomed pixels, the least height that fits the
  // window controls and, on macOS, where the traffic lights end, as
  // env(titlebar-area-x) does for the overlay on Windows and Linux.
  let sharedGeometry: Promise<string | undefined> | undefined;

  function shareGeometry(zoomFactor: number) {
    function pixels(size: number) {
      return `${Math.ceil(size / zoomFactor)}px`;
    }

    const trafficLightsEnd = trafficLights.x + trafficLights.width;
    const properties = [
      `--top-bar-min-height: ${pixels(captionButtonHeight)};`,
      ...(platform === "darwin"
        ? [`--traffic-lights-end: ${pixels(trafficLightsEnd)};`]
        : []),
    ];
    const previous = sharedGeometry;
    sharedGeometry = contents
      .insertCSS(`:root { ${properties.join(" ")} }`)
      .catch(() => undefined);
    void previous?.then((key) =>
      key ? contents.removeInsertedCSS(key).catch(() => {}) : undefined
    );
  }

  function refit() {
    window.setBackgroundColor(currentTheme().background);
    const zoomFactor = contents.getZoomFactor();
    const controls = windowControlOptions(platform, zoomFactor);

    if (controls.titleBarOverlay) {
      window.setTitleBarOverlay(controls.titleBarOverlay);
    } else {
      window.setWindowButtonPosition(controls.trafficLightPosition);
    }

    shareGeometry(zoomFactor);
  }

  refits.set(window, refit);
  // On US keyboards = and + share a key. Handle both here and suppress
  // the menu shortcut so a single key press never zooms twice.
  contents.on("before-input-event", (event, input) => {
    if (
      input.type !== "keyDown" ||
      (input.key !== "=" && input.key !== "+") ||
      input.alt ||
      input.isComposing ||
      input.meta !== (platform === "darwin") ||
      input.control !== (platform !== "darwin")
    ) {
      return;
    }

    event.preventDefault();
    changeZoom(window, "in");
  });
  // Ctrl and the mouse wheel. Electron reports it but leaves zooming to the app.
  contents.on("zoom-changed", (_event, direction) =>
    changeZoom(window, direction)
  );
  // Chromium can restore an earlier zoom level for the page.
  contents.on("did-finish-load", refit);
  nativeTheme.on("updated", refit);
  window.once("closed", () => nativeTheme.off("updated", refit));

  return window;
}

export function changeZoom(window: BaseWindow | undefined, action: ZoomAction) {
  if (!(window instanceof BrowserWindow)) {
    return;
  }

  const contents = window.webContents;

  switch (action) {
    case "in":
      contents.zoomLevel += 0.5;
      break;
    case "out":
      contents.zoomLevel -= 0.5;
      break;
    case "reset":
      contents.zoomLevel = 0;
      break;
    default:
      throw new Error("Invalid zoom action.");
  }

  refits.get(window)?.();
}

// Same steps and shortcuts as Electron's zoom roles, which can't tell Loadout
// to fit the window controls to the zoomed top bar.
const zoomItems: MenuItemConstructorOptions[] = [
  {
    label: "Actual Size",
    accelerator: "CommandOrControl+0",
    click: (_item, window) => changeZoom(window, "reset"),
  },
  {
    label: "Zoom In",
    accelerator: "CommandOrControl+Plus",
    click: (_item, window) => changeZoom(window, "in"),
  },
  {
    label: "Zoom Out",
    accelerator: "CommandOrControl+-",
    click: (_item, window) => changeZoom(window, "out"),
  },
];

export function applicationMenuTemplate(
  platform: DesktopPlatform,
  { developerTools = false } = {}
): MenuItemConstructorOptions[] {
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
      ...zoomItems,
      ...(platform === "darwin"
        ? ([{ type: "separator" }, { role: "togglefullscreen" }] as const)
        : []),
    ],
  };

  return platform === "darwin"
    ? [{ role: "appMenu" }, { role: "editMenu" }, view, { role: "windowMenu" }]
    : [{ role: "editMenu" }, view];
}
