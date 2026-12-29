import { z } from "zod";
import type { BuiltInTargetId } from "../api";
import { createSerialQueue } from "../serial-queue";
import {
  DamagedFileError,
  readJsonFile,
  readJsonFileIfIntact,
  writeJsonFileAtomically,
} from "../storage/json-file";

// Every object is loose, so a choice about one AI tool keeps what another
// version saved about the others.
const targetSettingsSchema = z.looseObject({
  builtInTargets: z.record(z.string(), z.looseObject({ enabled: z.boolean() })),
});

type TargetSettingsJson = z.infer<typeof targetSettingsSchema>;

export interface TargetSettings {
  /** All AI tools default to off because Loadout couldn't read the saved choices. */
  damaged?: boolean;
  isTargetEnabled(targetId: BuiltInTargetId): boolean;
}

export interface TargetSettingsFile {
  read(): Promise<TargetSettings>;
  saveEnabledChoice(
    targetId: BuiltInTargetId,
    enabled: boolean
  ): Promise<TargetSettings>;
}

const emptySettingsJson: TargetSettingsJson = { builtInTargets: {} };

function toTargetSettings(json: TargetSettingsJson): TargetSettings {
  return {
    isTargetEnabled: (targetId) =>
      json.builtInTargets[targetId]?.enabled === true,
  };
}

function withEnabledChoice(
  json: TargetSettingsJson,
  targetId: BuiltInTargetId,
  enabled: boolean
): TargetSettingsJson {
  return {
    ...json,
    builtInTargets: {
      ...json.builtInTargets,
      [targetId]: { enabled },
    },
  };
}

export function openTargetSettingsFile(filePath: string): TargetSettingsFile {
  const runSerially = createSerialQueue();

  return {
    async read() {
      try {
        return toTargetSettings(
          await readJsonFile(filePath, targetSettingsSchema, emptySettingsJson)
        );
      } catch (error) {
        if (!(error instanceof DamagedFileError)) {
          throw error;
        }

        return { ...toTargetSettings(emptySettingsJson), damaged: true };
      }
    },
    saveEnabledChoice(targetId, enabled) {
      return runSerially(async () => {
        const updated = withEnabledChoice(
          await readJsonFileIfIntact(
            filePath,
            targetSettingsSchema,
            emptySettingsJson
          ),
          targetId,
          enabled
        );
        await writeJsonFileAtomically(filePath, updated);

        return toTargetSettings(updated);
      });
    },
  };
}
