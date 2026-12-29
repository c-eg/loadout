import { nativeTheme } from "electron";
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
      if (!isAppearance(choice)) {
        throw new Error("Invalid appearance.");
      }

      if (saving) {
        throw new Error("An appearance change is already in progress.");
      }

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
