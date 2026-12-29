import { z } from "zod";
import type { UpdateSettings } from "../api";
import {
  readJsonFileIfIntact,
  writeJsonFileAtomically,
} from "../storage/json-file";

const defaults: UpdateSettings = {
  frequency: "daily",
  autoApplyUpdates: false,
};

const updateSettingsSchema: z.ZodType<UpdateSettings> = z.object({
  frequency: z.enum(["manual", "6h", "daily"]),
  autoApplyUpdates: z.boolean(),
});

export function openUpdateSettingsFile(path: string) {
  return {
    async getUpdateSettings() {
      // A damaged file can't establish consent to auto-apply. Leave it on
      // disk until the user saves a choice, and surface real I/O errors.
      return readJsonFileIfIntact(path, updateSettingsSchema, { ...defaults });
    },
    async setUpdateSettings(settings: UpdateSettings) {
      const choice = updateSettingsSchema.safeParse(settings);

      if (!choice.success) {
        throw new Error("Invalid update settings.");
      }

      await writeJsonFileAtomically(path, choice.data);
    },
  };
}
