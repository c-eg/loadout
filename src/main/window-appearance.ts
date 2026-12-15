import {
  BrowserWindow,
  nativeTheme,
  type BrowserWindowConstructorOptions,
} from "electron";
import { isAppearance, type CoreEngine } from "../core";

export async function withWindowAppearance(
  engine: CoreEngine
): Promise<CoreEngine> {
  // Chromium also applies this to prefers-color-scheme in the renderer.
  // A read error must not prevent startup. Settings reports it on open.
  nativeTheme.themeSource = await engine
    .getAppearance()
    .catch(() => "system" as const);

  let saving = false;
  return {
    ...engine,
    async setAppearance(choice) {
      if (!isAppearance(choice)) throw new Error("Invalid appearance.");
      if (saving)
        throw new Error("An appearance change is already in progress.");
      const previous = nativeTheme.themeSource;
      nativeTheme.themeSource = choice;
      saving = true;
      try {
        await engine.setAppearance(choice);
      } catch (error) {
        nativeTheme.themeSource = previous;
        throw error;
      } finally {
        saving = false;
      }
    },
  };
}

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
