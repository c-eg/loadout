import { readJsonFile, writeJsonFileAtomically } from '../storage/json-file';

export interface TargetSettings {
  builtInTargets: Record<string, { enabled: boolean }>;
}

export interface TargetSettingsFile {
  read(): Promise<TargetSettings>;
  saveEnabledChoice(targetId: string, enabled: boolean): Promise<TargetSettings>;
  saveEnabledChoicesNotYetMade(choices: Record<string, boolean>): Promise<TargetSettings>;
}

const emptySettings: TargetSettings = { builtInTargets: {} };

export function savedEnabledChoice(settings: TargetSettings, targetId: string): boolean | undefined {
  return settings.builtInTargets[targetId]?.enabled;
}

function withEnabledChoices(settings: TargetSettings, choices: Record<string, boolean>): TargetSettings {
  const builtInTargets = { ...settings.builtInTargets };
  for (const [targetId, enabled] of Object.entries(choices)) {
    builtInTargets[targetId] = { enabled };
  }
  return { ...settings, builtInTargets };
}

export function openTargetSettingsFile(filePath: string): TargetSettingsFile {
  let pendingWrite: Promise<unknown> = Promise.resolve();

  const read = () => readJsonFile<TargetSettings>(filePath, emptySettings);

  function update(change: (settings: TargetSettings) => TargetSettings): Promise<TargetSettings> {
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
      return update((settings) => withEnabledChoices(settings, { [targetId]: enabled }));
    },
    saveEnabledChoicesNotYetMade(choices) {
      return update((settings) => {
        const unmadeChoices = Object.fromEntries(
          Object.entries(choices).filter(
            ([targetId]) => savedEnabledChoice(settings, targetId) === undefined,
          ),
        );
        return withEnabledChoices(settings, unmadeChoices);
      });
    },
  };
}
