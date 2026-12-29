import { dialog, type BrowserWindow, type WebContents } from "electron";

// The renderer shows only Loadout, and never gets to ask for more.
export function lockDownRenderer(contents: WebContents) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false)
  );
}

export function confirmLeavingInstalls(
  window: BrowserWindow,
  isExiting: () => boolean
) {
  window.webContents.on("will-prevent-unload", (event) => {
    if (isExiting()) {
      event.preventDefault();

      return;
    }

    const choice = dialog.showMessageBoxSync(window, {
      type: "warning",
      buttons: ["Keep open", "Leave anyway"],
      defaultId: 0,
      cancelId: 0,
      message: "Loadout is still adding Skills",
      detail:
        "Closing or reloading this window cancels the ones still waiting and may interrupt the current one.",
    });

    // In Electron, cancelling this event allows the unload to proceed.
    if (choice === 1) {
      event.preventDefault();
    }
  });
}
