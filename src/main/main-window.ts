import { app, clipboard } from "electron";
import type { CoreEngine } from "../core";
import { gitHubLoginCommand } from "../shared/github-cli";
import {
  gitHubStatusChanged,
  installSkillsForRenderer,
  previewSourceForRenderer,
} from "../shared/loadout-bridge";
import { desktopPlatform } from "../shared/window-chrome";
import { registerLoadoutBridgeHandlers } from "./loadout-bridge-handlers";
import type { Profile } from "./profile";
import { quitWhenSetupAsks } from "./setup-shutdown";
import { bringToFront, changeZoom, createLoadoutWindow } from "./window-chrome";
import { confirmLeavingInstalls, lockDownRenderer } from "./window-guards";
import {
  mainWindowOptions,
  rendererLocation,
  windowIcon,
} from "./window-options";
import { registerWindowUpdateChecks } from "./window-update-checks";
import { createWindowsNotifications } from "./windows-notifications";
import {
  readWindowSettings,
  registerWindowsTray,
  signInSwitch,
} from "./windows-tray";

export const platform = desktopPlatform(process.platform);

// Launching Loadout while it runs shows its window, even one still loading.
export interface Relaunch {
  // Set once the user launches it again, which doesn't include Windows at sign-in.
  explicit: boolean;
  restore?: () => void;
}

export async function createMainWindow(
  engine: CoreEngine,
  { customRoot }: Profile,
  relaunch: Relaunch,
  headless: boolean
) {
  const windows = platform === "win32" && !headless;
  const signIn =
    platform === "win32" && app.commandLine.hasSwitch(signInSwitch);
  const settings =
    windows || signIn
      ? await readWindowSettings(engine, signIn).catch(() => undefined)
      : undefined;

  // A Run entry can outlive the profile. Require consent before wiring up
  // the launch check, unless another launch has explicitly requested the UI.
  if (signIn && !settings?.startWithWindows && !relaunch.explicit) {
    app.quit();

    return;
  }

  const window = createLoadoutWindow(mainWindowOptions(headless), platform);
  const contents = window.webContents;
  const rendererUrl = rendererLocation();
  confirmLeavingInstalls(window, () => !!tray?.exiting);
  lockDownRenderer(contents);

  const checks = registerWindowUpdateChecks(
    window,
    engine,
    windows
      ? createWindowsNotifications(window, () => tray?.openScreen("updates"))
      : undefined
  );

  if (windows) {
    app.once("before-quit", checks.stop);
  }

  const tray = windows
    ? registerWindowsTray({
        window,
        engine,
        initialSettings: settings,
        icon: windowIcon,
        check: () => void checks.checkFromTray(),
        profileRoot: customRoot,
      })
    : undefined;

  if (tray && app.isPackaged) {
    quitWhenSetupAsks(window);
  }

  if (!headless) {
    window.once("ready-to-show", () => {
      relaunch.restore = tray?.restore ?? (() => bringToFront(window));

      if (!tray) {
        return window.show();
      }

      if (relaunch.explicit) {
        tray.restore();
      } else {
        tray.open(signIn);
      }
    });
  }

  registerLoadoutBridgeHandlers(contents, rendererUrl, {
    ...engine,
    previewSource: previewSourceForRenderer(engine),
    installSkills: installSkillsForRenderer(engine),
    checkForUpdates: checks.checkForUpdates,
    async changeZoom(action) {
      changeZoom(window, action);
    },
    getWindowSettings: tray?.getWindowSettings ?? engine.getWindowSettings,
    setWindowSettings: tray?.setWindowSettings ?? engine.setWindowSettings,
    copyGitHubLoginCommand: () => clipboard.writeText(gitHubLoginCommand),
  });

  const stopTelling = engine.onGitHubStatusChange((status) => {
    if (!contents.isDestroyed()) {
      contents.send(gitHubStatusChanged, status);
    }
  });
  window.once("closed", () => {
    relaunch.restore = undefined;
    stopTelling();
  });
  void window.loadURL(rendererUrl);
}
