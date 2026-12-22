import type { BuiltInTargetId, SkillChoice } from "../api";
import { createSerialQueue } from "../serial-queue";
import { readJsonFile, writeJsonFileAtomically } from "../storage/json-file";

interface TargetChoicesJson {
  enabled: boolean;
  skills?: unknown;
}

interface TargetSettingsJson {
  builtInTargets: Partial<Record<BuiltInTargetId, TargetChoicesJson>>;
}

export interface TargetSettings {
  isTargetEnabled(targetId: BuiltInTargetId): boolean;
  skillChoiceFor(targetId: BuiltInTargetId): SkillChoice | undefined;
}

export interface TargetSettingsFile {
  read(): Promise<TargetSettings>;
  saveEnabledChoice(
    targetId: BuiltInTargetId,
    enabled: boolean
  ): Promise<TargetSettings>;
  // Undefined forgets the choice, as if the user had never made one.
  saveSkillChoice(
    targetId: BuiltInTargetId,
    choice: SkillChoice | undefined
  ): Promise<TargetSettings>;
}

const emptySettingsJson: TargetSettingsJson = { builtInTargets: {} };

// A choice Loadout can't read counts as none, so the user is asked again.
function parseSkillChoice(value: unknown): SkillChoice | undefined {
  if (!value || typeof value !== "object" || !("kind" in value)) return;
  if (value.kind === "every" || value.kind === "picked")
    return { kind: value.kind };
  if (
    value.kind === "repositories" &&
    "repositories" in value &&
    Array.isArray(value.repositories) &&
    value.repositories.length > 0 &&
    value.repositories.every((name) => typeof name === "string")
  )
    return { kind: value.kind, repositories: value.repositories };
}

function toTargetSettings(json: TargetSettingsJson): TargetSettings {
  return {
    isTargetEnabled: (targetId) =>
      json.builtInTargets[targetId]?.enabled === true,
    skillChoiceFor: (targetId) =>
      parseSkillChoice(json.builtInTargets[targetId]?.skills),
  };
}

function withChoices(
  json: TargetSettingsJson,
  targetId: BuiltInTargetId,
  choices: Partial<TargetChoicesJson>
): TargetSettingsJson {
  return {
    ...json,
    builtInTargets: {
      ...json.builtInTargets,
      [targetId]: {
        enabled: false,
        ...json.builtInTargets[targetId],
        ...choices,
      },
    },
  };
}

export function openTargetSettingsFile(filePath: string): TargetSettingsFile {
  const runSerially = createSerialQueue();

  const readSettingsJson = () =>
    readJsonFile<TargetSettingsJson>(filePath, emptySettingsJson);

  function save(
    targetId: BuiltInTargetId,
    choices: Partial<TargetChoicesJson>
  ) {
    return runSerially(async () => {
      const updated = withChoices(await readSettingsJson(), targetId, choices);
      await writeJsonFileAtomically(filePath, updated);
      return toTargetSettings(updated);
    });
  }

  return {
    async read() {
      return toTargetSettings(await readSettingsJson());
    },
    saveEnabledChoice: (targetId, enabled) => save(targetId, { enabled }),
    async saveSkillChoice(targetId, choice) {
      const skills = parseSkillChoice(choice);
      if (choice && !skills) throw new Error("Invalid Skill choice.");
      return save(targetId, { skills });
    },
  };
}
