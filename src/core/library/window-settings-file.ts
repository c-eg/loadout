import { z } from "zod";
import type { WindowSettings } from "../api";
import {
  readJsonFileIfIntact,
  writeJsonFileAtomically,
} from "../storage/json-file";

// Each choice is independent, so a damaged one leaves the others alone.
const windowSettingsSchema = z.object({
  startWithWindows: z.boolean().catch(false),
  minimiseToTray: z.boolean().catch(false),
  closeToTray: z.boolean().catch(false),
});

const off: WindowSettings = {
  startWithWindows: false,
  minimiseToTray: false,
  closeToTray: false,
};

export function openWindowSettingsFile(path: string) {
  return {
    async read(): Promise<WindowSettings> {
      return readJsonFileIfIntact(path, windowSettingsSchema, { ...off });
    },
    async save(choice: WindowSettings) {
      const parsed = windowSettingsSchema.safeParse(choice).data;

      if (
        !parsed ||
        parsed.startWithWindows !== choice.startWithWindows ||
        parsed.minimiseToTray !== choice.minimiseToTray ||
        parsed.closeToTray !== choice.closeToTray
      ) {
        throw new Error("Invalid window settings.");
      }

      await writeJsonFileAtomically(path, parsed);
    },
  };
}
