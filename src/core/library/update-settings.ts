import type { UpdateSettings } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

const defaults: UpdateSettings = {
  frequency: "daily",
  autoApplyUpdates: false,
};

function parseSettings(value: unknown): UpdateSettings | undefined {
  if (
    !value ||
    typeof value !== "object" ||
    !("frequency" in value) ||
    !("autoApplyUpdates" in value)
  )
    return;
  const { frequency, autoApplyUpdates } = value;
  if (
    (frequency !== "manual" && frequency !== "6h" && frequency !== "daily") ||
    typeof autoApplyUpdates !== "boolean"
  )
    return;
  return { frequency, autoApplyUpdates };
}

export function openUpdateSettingsFile(path: string) {
  return {
    async getUpdateSettings() {
      // A damaged file can't establish consent to auto-apply. Leave it on
      // disk until the user saves a choice, and surface real I/O errors.
      try {
        const saved = await readJsonFile<unknown>(path, defaults);
        return parseSettings(saved) ?? { ...defaults };
      } catch (error) {
        if (error instanceof SyntaxError) return { ...defaults };
        throw error;
      }
    },
    async setUpdateSettings(settings: UpdateSettings) {
      const choice = parseSettings(settings);
      if (!choice) throw new Error("Invalid update settings.");
      await writeJsonFileAtomically(path, choice);
    },
  };
}
