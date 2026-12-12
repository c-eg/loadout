import type { BuiltInTargetId, CustomTarget } from "../api";
import { createSerialQueue } from "../serial-queue";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

interface CustomTargetJson {
  id: string;
  name: string;
  skillsDir: string;
  enabled: boolean;
}

interface TargetSettingsJson {
  builtInTargets: Partial<Record<BuiltInTargetId, { enabled: boolean }>>;
  customTargets: CustomTargetJson[];
}

export interface TargetSettings {
  isBuiltInTargetEnabled(targetId: BuiltInTargetId): boolean;
  customTargets: readonly CustomTarget[];
}

export interface TargetSettingsFile {
  read(): Promise<TargetSettings>;
  saveBuiltInEnabledChoice(
    targetId: BuiltInTargetId,
    enabled: boolean
  ): Promise<TargetSettings>;
  saveCustomEnabledChoice(
    targetId: string,
    enabled: boolean
  ): Promise<CustomTarget>;
  addCustomTarget(target: CustomTarget): Promise<void>;
  removeCustomTarget(targetId: string): Promise<void>;
}

const emptySettingsJson: TargetSettingsJson = {
  builtInTargets: {},
  customTargets: [],
};

function toCustomTarget({
  id,
  name,
  skillsDir,
  enabled,
}: CustomTargetJson): CustomTarget {
  return { kind: "custom", id, name, skillsDir, enabled };
}

function toCustomTargetJson({
  id,
  name,
  skillsDir,
  enabled,
}: CustomTarget): CustomTargetJson {
  return { id, name, skillsDir, enabled };
}

function toTargetSettings(json: TargetSettingsJson): TargetSettings {
  return {
    isBuiltInTargetEnabled: (targetId) =>
      json.builtInTargets[targetId]?.enabled === true,
    customTargets: json.customTargets.map(toCustomTarget),
  };
}

function findCustomTargetJson(
  json: TargetSettingsJson,
  targetId: string
): CustomTargetJson {
  const target = json.customTargets.find(
    (candidate) => candidate.id === targetId
  );
  if (!target) {
    throw new Error(`Unknown Target: ${targetId}`);
  }
  return target;
}

function withBuiltInEnabledChoice(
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

function withCustomEnabledChoice(
  json: TargetSettingsJson,
  targetId: string,
  enabled: boolean
): TargetSettingsJson {
  const changed = findCustomTargetJson(json, targetId);
  return {
    ...json,
    customTargets: json.customTargets.map((target) =>
      target === changed ? { ...target, enabled } : target
    ),
  };
}

function withCustomTarget(
  json: TargetSettingsJson,
  target: CustomTarget
): TargetSettingsJson {
  return {
    ...json,
    customTargets: [...json.customTargets, toCustomTargetJson(target)],
  };
}

function withoutCustomTarget(
  json: TargetSettingsJson,
  targetId: string
): TargetSettingsJson {
  const removed = findCustomTargetJson(json, targetId);
  return {
    ...json,
    customTargets: json.customTargets.filter((target) => target !== removed),
  };
}

export function openTargetSettingsFile(filePath: string): TargetSettingsFile {
  const runSerially = createSerialQueue();

  async function readSettingsJson(): Promise<TargetSettingsJson> {
    const saved = await readJsonFile<Partial<TargetSettingsJson>>(filePath, {});
    return { ...emptySettingsJson, ...saved };
  }

  function update(
    change: (json: TargetSettingsJson) => TargetSettingsJson
  ): Promise<TargetSettingsJson> {
    return runSerially(async () => {
      const updated = change(await readSettingsJson());
      await writeJsonFileAtomically(filePath, updated);
      return updated;
    });
  }

  return {
    async read() {
      return toTargetSettings(await readSettingsJson());
    },
    async saveBuiltInEnabledChoice(targetId, enabled) {
      return toTargetSettings(
        await update((json) =>
          withBuiltInEnabledChoice(json, targetId, enabled)
        )
      );
    },
    async saveCustomEnabledChoice(targetId, enabled) {
      const json = await update((current) =>
        withCustomEnabledChoice(current, targetId, enabled)
      );
      return toCustomTarget(findCustomTargetJson(json, targetId));
    },
    async addCustomTarget(target) {
      await update((json) => withCustomTarget(json, target));
    },
    async removeCustomTarget(targetId) {
      await update((json) => withoutCustomTarget(json, targetId));
    },
  };
}
