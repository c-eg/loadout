import type { CoreEngine } from "../core/api";

export type {
  BuiltInTargetId,
  InstallSkillRequest,
  LibrarySkill,
  SkillPreview,
  SkillSource,
  SkillTargetChange,
  Target,
  TargetPause,
  TargetReference,
  UnmanagedSkill,
  UnmanagedSkillReference,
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
  setSkillActiveInTarget: "loadout:set-skill-active-in-target",
  removeSkillFromLibrary: "loadout:remove-skill-from-library",
  listUnmanagedSkills: "loadout:list-unmanaged-skills",
  openUnmanagedSkillFolder: "loadout:open-unmanaged-skill-folder",
  removeUnmanagedSkill: "loadout:remove-unmanaged-skill",
} as const satisfies Record<keyof LoadoutBridge, string>;
