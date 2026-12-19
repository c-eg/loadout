import { join } from "node:path";
import { app, Menu, Tray, type BrowserWindow } from "electron";
import type { CoreEngine, WindowSettings } from "../core";

export const signInSwitch = "loadout-sign-in";

export async function registerWindowsTray(
  window: BrowserWindow,
  engine: CoreEngine,
  icon: string,
  check: () => void,
  profileRoot?: string
) {
  let settings = await engine.getWindowSettings().catch(() => undefined);
  let tray: Tray | undefined;
  let phase: "running" | "draining" | "quitting" = "running";

  function restore() {
    if (phase !== "running") return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  let unavailable = false;
  function removeTray() {
    tray?.destroy();
    tray = undefined;
  }

  function setup() {
    if (!settings || !Object.values(settings).some(Boolean)) {
      if (tray && !window.isVisible()) restore();
      removeTray();
      return;
    }
    if (tray || unavailable || phase !== "running") return;
    try {
      tray = new Tray(icon);
      tray.setToolTip("Loadout");
      tray.on("double-click", restore);
      tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: "Check for Skill Updates", click: check },
          { type: "separator" },
          { label: "Exit Loadout", click: () => app.quit() },
        ])
      );
    } catch {
      unavailable = true;
      removeTray();
    }
  }

  setup();
  app.on("before-quit", (event) => {
    if (phase === "quitting") return;
    event.preventDefault();
    if (phase === "draining") return;
    phase = "draining";
    void engine.prepareToQuit().then(() => {
      phase = "quitting";
      app.quit();
    });
  });
  window.on("minimize", () => {
    if (tray && settings?.minimiseToTray) window.hide();
  });
  window.on("close", (event) => {
    if (phase === "draining") event.preventDefault();
    if (tray && settings?.closeToTray && phase === "running") {
      event.preventDefault();
      window.hide();
    }
  });
  window.once("closed", removeTray);

  return {
    restore,
    get exiting() {
      return phase !== "running";
    },
    open(signIn: boolean) {
      if (!signIn || !settings?.startWithWindows) window.show();
      else if (!tray) window.minimize();
    },
    async setWindowSettings(next: WindowSettings) {
      const previous = settings ?? (await engine.getWindowSettings());
      await engine.setWindowSettings(next);
      if (previous.startWithWindows !== next.startWithWindows) {
        try {
          app.setLoginItemSettings({
            name: app.isPackaged ? "Loadout" : "Loadout Development",
            openAtLogin: next.startWithWindows,
            args: [
              ...(app.isPackaged
                ? []
                : [join(import.meta.dirname, "index.js")]),
              ...(profileRoot ? [`--user-data-dir=${profileRoot}`] : []),
              `--${signInSwitch}`,
            ],
          });
        } catch (error) {
          await engine.setWindowSettings(previous);
          throw error;
        }
      }
      settings = next;
      setup();
    },
  };
}
