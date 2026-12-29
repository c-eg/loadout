import { z } from "zod";
import type { BuiltInTargetId } from "../api";
import { createSerialQueue } from "../serial-queue";
import {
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

  // A damaged file can't show which AI tools the user chose, so all are off.
  const readSettingsJson = () =>
    readJsonFileIfIntact(filePath, targetSettingsSchema, emptySettingsJson);

  return {
    async read() {
      return toTargetSettings(await readSettingsJson());
    },
    saveEnabledChoice(targetId, enabled) {
      return runSerially(async () => {
        const updated = withEnabledChoice(
          await readSettingsJson(),
          targetId,
          enabled
        );
        await writeJsonFileAtomically(filePath, updated);
        return toTargetSettings(updated);
      });
    },
  };
}
