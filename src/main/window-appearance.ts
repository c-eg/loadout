import {
  BrowserWindow,
  nativeTheme,
  type BrowserWindowConstructorOptions,
} from "electron";

// Match the renderer's --surface before Chromium paints its first frame.
function windowBackgroundColor() {
  return nativeTheme.shouldUseDarkColors ? "#17171b" : "#f7f7f8";
}

export function createThemedWindow(options: BrowserWindowConstructorOptions) {
  const window = new BrowserWindow({
    ...options,
    backgroundColor: windowBackgroundColor(),
  });
  const update = () => window.setBackgroundColor(windowBackgroundColor());
  nativeTheme.on("updated", update);
  window.once("closed", () => nativeTheme.off("updated", update));
  return window;
}
