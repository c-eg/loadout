import type { CoreEngine } from "../core/api";

export type {
  BuiltInTargetId,
  InstallSkillRequest,
  LibrarySkill,
  SkillPreview,
  SkillSource,
  Target,
  TargetPause,
  TargetReference,
} from "../core/api";

export type LoadoutBridge = CoreEngine;

export type LoadoutBridgeResponse<T> =
  { ok: true; value: T } | { ok: false; message: string };

export const loadoutBridgeChannels = {
  listTargets: "loadout:list-targets",
  setTargetEnabled: "loadout:set-target-enabled",
  previewSkill: "loadout:preview-skill",
  installSkill: "loadout:install-skill",
  listLibrarySkills: "loadout:list-library-skills",
} as const satisfies Record<keyof LoadoutBridge, string>;
