import { isAppearance, type Appearance } from "../api";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

export function openAppearanceFile(path: string) {
  return {
    async read(): Promise<Appearance> {
      try {
        const saved = await readJsonFile<{ appearance?: unknown } | null>(
          path,
          null
        );
        return isAppearance(saved?.appearance) ? saved.appearance : "system";
      } catch (error) {
        if (error instanceof SyntaxError) return "system";
        throw error;
      }
    },
    async save(appearance: Appearance) {
      if (!isAppearance(appearance)) throw new Error("Invalid appearance.");
      await writeJsonFileAtomically(path, { appearance });
    },
  };
}
