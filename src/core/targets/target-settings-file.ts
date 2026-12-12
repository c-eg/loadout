import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

export interface TargetSettings {
  builtInTargets: Record<string, { enabled: boolean }>;
}

export interface TargetSettingsFile {
  read(): Promise<TargetSettings>;
  saveEnabledChoice(
    targetId: string,
    enabled: boolean
  ): Promise<TargetSettings>;
}

const emptySettings: TargetSettings = { builtInTargets: {} };

export function savedEnabledChoice(
  settings: TargetSettings,
  targetId: string
): boolean | undefined {
  return settings.builtInTargets[targetId]?.enabled;
}

function withEnabledChoice(
  settings: TargetSettings,
  targetId: string,
  enabled: boolean
): TargetSettings {
  return {
    ...settings,
    builtInTargets: {
      ...settings.builtInTargets,
      [targetId]: { enabled },
    },
  };
}

export function openTargetSettingsFile(filePath: string): TargetSettingsFile {
  let pendingWrite: Promise<unknown> = Promise.resolve();

  const read = () => readJsonFile<TargetSettings>(filePath, emptySettings);

  function update(
    change: (settings: TargetSettings) => TargetSettings
  ): Promise<TargetSettings> {
    const write = pendingWrite.then(async () => {
      const updated = change(await read());
      await writeJsonFileAtomically(filePath, updated);
      return updated;
    });
    pendingWrite = write.catch(() => undefined);
    return write;
  }

  return {
    read,
    saveEnabledChoice(targetId, enabled) {
      return update((settings) =>
        withEnabledChoice(settings, targetId, enabled)
      );
    },
  };
}
