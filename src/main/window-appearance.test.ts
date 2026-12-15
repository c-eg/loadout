import { EventEmitter } from "node:events";
import { nativeTheme, type BrowserWindowConstructorOptions } from "electron";
import { expect, it, vi } from "vitest";
import { createThemedWindow } from "./window-appearance";

vi.mock("electron", () => ({
  nativeTheme: Object.assign(new EventEmitter(), {
    themeSource: "system",
    shouldUseDarkColors: true,
  }),
  BrowserWindow: class extends EventEmitter {
    private background: BrowserWindowConstructorOptions["backgroundColor"];
    constructor(options: BrowserWindowConstructorOptions) {
      super();
      this.background = options.backgroundColor;
    }
    getBackgroundColor() {
      return this.background;
    }
    setBackgroundColor(color: string) {
      this.background = color;
    }
  },
}));

it("opens dark on a dark system, follows OS changes and stops after close", () => {
  const window = createThemedWindow({});
  expect(window.getBackgroundColor()).toBe("#17171b");
  Object.assign(nativeTheme, { shouldUseDarkColors: false });
  nativeTheme.emit("updated");
  expect(window.getBackgroundColor()).toBe("#f7f7f8");
  window.emit("closed");
  Object.assign(nativeTheme, { shouldUseDarkColors: true });
  nativeTheme.emit("updated");
  expect(window.getBackgroundColor()).toBe("#f7f7f8");
});
