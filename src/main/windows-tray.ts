import { join } from "node:path";
import { app, Menu, Tray, type BrowserWindow } from "electron";
import type { CoreEngine, WindowSettings } from "../core";
import {
  destinations,
  navigate,
  type Destination,
} from "../shared/loadout-bridge";
import { bringToFront } from "./window-chrome";

export const signInSwitch = "loadout-sign-in";

export async function readWindowSettings(engine: CoreEngine, signIn: boolean) {
  const saved = await engine.getWindowSettings();

  if (app.isPackaged && !signIn && saved.startWithWindows) {
    // Uninstall removes the login item but keeps the profile. Require a new
    // opt-in if it's gone. An entry disabled in Task Manager still exists.
    try {
      const { launchItems } = app.getLoginItemSettings();

      if (
        !launchItems.some(
          ({ name, scope }) => name === "Loadout" && scope === "user"
        )
      ) {
        return { ...saved, startWithWindows: false };
      }
    } catch {
      // An unavailable registry is not evidence of removal.
    }
  }

  return saved;
}

export function registerWindowsTray({
  window,
  engine,
  initialSettings,
  icon,
  check,
  profileRoot,
}: {
  window: BrowserWindow;
  engine: CoreEngine;
  initialSettings: WindowSettings | undefined;
  icon: string;
  check: () => void;
  profileRoot?: string;
}) {
  const contents = window.webContents;
  let settings = initialSettings;
  let tray: Tray | undefined;
  let phase: "running" | "draining" | "quitting" = "running";

  function restore() {
    if (phase === "running") {
      bringToFront(window);
    }
  }

  // The tray can be used at sign-in before the renderer is listening.
  let pending: Destination | undefined;

  function openScreen(destination: Destination) {
    if (phase !== "running" || contents.isDestroyed()) {
      return;
    }

    contents.off("did-finish-load", openPending);
    pending = destination;

    if (contents.isLoadingMainFrame()) {
      contents.once("did-finish-load", openPending);
    } else {
      openPending();
    }
  }

  function openPending() {
    if (phase !== "running" || !pending || contents.isDestroyed()) {
      return;
    }

    restore();
    contents.send(navigate, pending);
    pending = undefined;
  }

  let unavailable = false;

  function removeTray() {
    tray?.destroy();
    tray = undefined;
  }

  function setup() {
    if (!settings || !Object.values(settings).some(Boolean)) {
      if (tray && !window.isVisible()) {
        restore();
      }

      removeTray();

      return;
    }

    if (tray || unavailable || phase !== "running") {
      return;
    }

    try {
      tray = new Tray(icon);
      tray.setToolTip("Loadout");
      tray.on("double-click", restore);
      tray.setContextMenu(
        Menu.buildFromTemplate([
          ...destinations.map(({ id, label }) => ({
            label,
            click: () => openScreen(id),
          })),
          { type: "separator" },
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
    if (phase === "quitting") {
      return;
    }

    event.preventDefault();

    if (phase === "draining") {
      return;
    }

    phase = "draining";
    void engine.prepareToQuit().then(() => {
      phase = "quitting";
      app.quit();
    });
  });
  window.on("minimize", () => {
    if (tray && settings?.minimiseToTray) {
      window.hide();
    }
  });
  window.on("close", (event) => {
    if (phase === "draining") {
      event.preventDefault();
    }

    if (tray && settings?.closeToTray && phase === "running") {
      event.preventDefault();
      window.hide();
    }
  });
  window.once("closed", removeTray);

  return {
    restore,
    openScreen,
    get exiting() {
      return phase !== "running";
    },
    open(signIn: boolean) {
      if (!signIn) {
        window.show();
      } else if (!tray) {
        window.minimize();
      }
    },
    getWindowSettings: async () =>
      settings ?? readWindowSettings(engine, false),
    async setWindowSettings(next: WindowSettings) {
      const previous = settings ?? (await readWindowSettings(engine, false));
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
