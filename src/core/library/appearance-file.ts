import { z } from "zod";
import { isAppearance, type Appearance } from "../api";
import {
  readJsonFileIfIntact,
  writeJsonFileAtomically,
} from "../storage/json-file";

const appearanceSchema = z.object({
  appearance: z.custom<Appearance>(isAppearance),
});

export function openAppearanceFile(path: string) {
  return {
    async read(): Promise<Appearance> {
      const saved = await readJsonFileIfIntact(path, appearanceSchema, {
        appearance: "system",
      });

      return saved.appearance;
    },
    async save(appearance: Appearance) {
      if (!isAppearance(appearance)) {
        throw new Error("Invalid appearance.");
      }

      await writeJsonFileAtomically(path, { appearance });
    },
  };
}
