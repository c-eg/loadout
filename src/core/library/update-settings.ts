import type { UpdateSettings } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

const defaults: UpdateSettings = {
  frequency: "daily",
  autoApplyUpdates: false,
};

function validate({
  frequency,
  autoApplyUpdates,
}: UpdateSettings): UpdateSettings {
  if (
    (frequency !== "manual" && frequency !== "6h" && frequency !== "daily") ||
    typeof autoApplyUpdates !== "boolean"
  )
    throw new Error("Invalid update settings.");
  return { frequency, autoApplyUpdates };
}

export function openUpdateSettingsFile(path: string) {
  return {
    async getUpdateSettings() {
      return validate(await readJsonFile(path, defaults));
    },
    async setUpdateSettings(settings: UpdateSettings) {
      await writeJsonFileAtomically(path, validate(settings));
    },
  };
}
