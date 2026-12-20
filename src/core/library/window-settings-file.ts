import type { WindowSettings } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

function settings(value: unknown): WindowSettings {
  const saved = value && typeof value === "object" ? value : {};
  return {
    startWithWindows:
      "startWithWindows" in saved && saved.startWithWindows === true,
    minimiseToTray: "minimiseToTray" in saved && saved.minimiseToTray === true,
    closeToTray: "closeToTray" in saved && saved.closeToTray === true,
  };
}

export function openWindowSettingsFile(path: string) {
  return {
    async read() {
      try {
        return settings(await readJsonFile<unknown>(path, {}));
      } catch (error) {
        if (error instanceof SyntaxError) return settings({});
        throw error;
      }
    },
    async save(choice: WindowSettings) {
      const parsed = settings(choice);
      if (
        !choice ||
        parsed.startWithWindows !== choice.startWithWindows ||
        parsed.minimiseToTray !== choice.minimiseToTray ||
        parsed.closeToTray !== choice.closeToTray
      )
        throw new Error("Invalid window settings.");
      await writeJsonFileAtomically(path, parsed);
    },
  };
}
