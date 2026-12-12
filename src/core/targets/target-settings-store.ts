import { readJsonFile, writeJsonFileAtomically } from '../storage/json-file';

export interface TargetSettings {
  builtInTargets: Record<string, { enabled: boolean }>;
}

export interface TargetSettingsStore {
  read(): Promise<TargetSettings>;
  setBuiltInTargetEnabled(targetId: string, enabled: boolean): Promise<TargetSettings>;
}

const emptySettings: TargetSettings = { builtInTargets: {} };

export function createTargetSettingsStore(filePath: string): TargetSettingsStore {
  let pendingWrite: Promise<unknown> = Promise.resolve();

  const read = () => readJsonFile<TargetSettings>(filePath, emptySettings);

  return {
    read,
    setBuiltInTargetEnabled(targetId, enabled) {
      const write = pendingWrite.then(async () => {
        const settings = await read();
        const updated: TargetSettings = {
          ...settings,
          builtInTargets: { ...settings.builtInTargets, [targetId]: { enabled } },
        };
        await writeJsonFileAtomically(filePath, updated);
        return updated;
      });
      pendingWrite = write.catch(() => undefined);
      return write;
    },
  };
}
