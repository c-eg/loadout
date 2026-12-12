import type { BuiltInTargetId } from "../api";
import { createSerialQueue } from "../serial-queue";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

interface TargetSettingsJson {
  builtInTargets: Partial<Record<BuiltInTargetId, { enabled: boolean }>>;
}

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

  const readSettingsJson = () =>
    readJsonFile<TargetSettingsJson>(filePath, emptySettingsJson);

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
