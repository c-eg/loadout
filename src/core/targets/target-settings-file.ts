import { createSerialQueue } from "../serial-queue";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

export interface SavedCustomTarget {
  id: string;
  name: string;
  skillsDir: string;
  enabled: boolean;
}

export interface TargetSettings {
  builtInTargets: Record<string, { enabled: boolean }>;
  customTargets: SavedCustomTarget[];
}

export interface TargetSettingsFile {
  read(): Promise<TargetSettings>;
  saveBuiltInEnabledChoice(
    targetId: string,
    enabled: boolean
  ): Promise<TargetSettings>;
  saveCustomEnabledChoice(
    targetId: string,
    enabled: boolean
  ): Promise<SavedCustomTarget>;
  addCustomTarget(target: SavedCustomTarget): Promise<TargetSettings>;
  removeCustomTarget(targetId: string): Promise<TargetSettings>;
}

const emptySettings: TargetSettings = { builtInTargets: {}, customTargets: [] };

export function savedBuiltInEnabledChoice(
  settings: TargetSettings,
  targetId: string
): boolean | undefined {
  return settings.builtInTargets[targetId]?.enabled;
}

export function savedCustomTargets(
  settings: TargetSettings
): readonly SavedCustomTarget[] {
  return settings.customTargets;
}

function findSavedCustomTarget(
  settings: TargetSettings,
  targetId: string
): SavedCustomTarget {
  const target = settings.customTargets.find(
    (candidate) => candidate.id === targetId
  );
  if (!target) {
    throw new Error(`Unknown Target: ${targetId}`);
  }
  return target;
}

function withBuiltInEnabledChoice(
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

function withCustomEnabledChoice(
  settings: TargetSettings,
  targetId: string,
  enabled: boolean
): TargetSettings {
  findSavedCustomTarget(settings, targetId);
  return {
    ...settings,
    customTargets: settings.customTargets.map((target) =>
      target.id === targetId ? { ...target, enabled } : target
    ),
  };
}

function withCustomTarget(
  settings: TargetSettings,
  target: SavedCustomTarget
): TargetSettings {
  return { ...settings, customTargets: [...settings.customTargets, target] };
}

function withoutCustomTarget(
  settings: TargetSettings,
  targetId: string
): TargetSettings {
  findSavedCustomTarget(settings, targetId);
  return {
    ...settings,
    customTargets: settings.customTargets.filter(
      (target) => target.id !== targetId
    ),
  };
}

export function openTargetSettingsFile(filePath: string): TargetSettingsFile {
  const runSerially = createSerialQueue();

  async function read(): Promise<TargetSettings> {
    const saved = await readJsonFile<Partial<TargetSettings>>(filePath, {});
    return { ...emptySettings, ...saved };
  }

  function update(
    change: (settings: TargetSettings) => TargetSettings
  ): Promise<TargetSettings> {
    return runSerially(async () => {
      const updated = change(await read());
      await writeJsonFileAtomically(filePath, updated);
      return updated;
    });
  }

  return {
    read,
    saveBuiltInEnabledChoice(targetId, enabled) {
      return update((settings) =>
        withBuiltInEnabledChoice(settings, targetId, enabled)
      );
    },
    async saveCustomEnabledChoice(targetId, enabled) {
      const settings = await update((current) =>
        withCustomEnabledChoice(current, targetId, enabled)
      );
      return findSavedCustomTarget(settings, targetId);
    },
    addCustomTarget(target) {
      return update((settings) => withCustomTarget(settings, target));
    },
    removeCustomTarget(targetId) {
      return update((settings) => withoutCustomTarget(settings, targetId));
    },
  };
}
