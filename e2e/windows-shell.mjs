import { EventEmitter } from "node:events";
import { app, BrowserWindow as NativeWindow } from "electron";
export * from "electron";

export class BrowserWindow extends NativeWindow {
  constructor(options) {
    super({
      ...options,
      show: false,
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        ...options.webPreferences,
        offscreen: true,
        backgroundThrottling: false,
      },
    });
  }
}

export class Tray extends EventEmitter {
  setToolTip() {}

  setContextMenu(menu) {
    this.select = (label) =>
      menu.items.find((item) => item.label === label).click();
    app.on("test-tray-menu", this.select);
  }

  destroy() {
    app.off("test-tray-menu", this.select);
  }
}

export class Notification extends EventEmitter {
  static isSupported() {
    return true;
  }

  show() {
    app.once("test-activate-notification", () => this.emit("click"));
  }
}
